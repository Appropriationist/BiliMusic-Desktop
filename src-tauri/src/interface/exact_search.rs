//! Search that answers with songs, and a second call that answers with versions.
//!
//! The two questions are separate, and separating them is what makes each one
//! usable:
//!
//! * **`bili_search_songs`** — "what songs match these words?" It asks the
//!   catalogue and returns a **page of songs**. No Bilibili traffic, so paging is
//!   cheap: a singer with 600 songs can be walked 30 at a time. This is the list
//!   the user browses.
//! * **`bili_song_versions`** — "what uploads exist for this one song?" It takes
//!   one catalogue song, searches Bilibili for it, scores the uploads and returns
//!   them grouped by kind. This is what opens when a row is picked.
//!
//! An earlier revision did both in one call: it searched Bilibili once per
//! catalogue row, so every row carried its own version list. That is why three
//! releases of 发如雪 showed three identical lists, and why a singer's list stopped
//! at a dozen entries — the Bilibili searches were the ceiling.

use super::error::CommandError;
use crate::domain::scoring::{ScoreCandidate, ScoreTarget};
use crate::domain::song_group::{group_song, SongGroup};
use crate::infrastructure::providers::bilibili::{BilibiliProvider, SearchItem};
use crate::infrastructure::providers::domestic_music::MusicSong;
use serde::Serialize;
use std::collections::HashMap;
use tauri::State;

/// Songs per page. The catalogue answers this size in one request.
const PAGE_SIZE: usize = 30;

/// Uploads fetched per song when resolving versions. One page is what the
/// scoring needs to find the original; more would only add tails.
const VERSION_PAGE_SIZE: u32 = 20;

/// One song as the catalogue describes it. No Bilibili data yet.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogSong {
    /// Catalogue identity: `artist:name:duration`. Stable across pages and
    /// distinct from another song that happens to share a name.
    pub id: String,
    pub name: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_seconds: f64,
    pub cover_url: Option<String>,
}

/// A page of catalogue songs.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SongPage {
    pub songs: Vec<CatalogSong>,
    /// Offset to request next; `total` says when to stop.
    pub next_offset: usize,
    pub has_more: bool,
    /// Total matches the catalogue knows about, for "共 N 首" on the page header.
    pub total: usize,
}

/// One song with its uploads, for the version page.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SongVersions {
    pub song: CatalogSong,
    /// `None` when Bilibili has nothing for this song.
    pub group: Option<SongGroup>,
    /// Keywords actually searched, so an unexpected set is explainable.
    pub searched: Vec<String>,
}

/// Search the catalogue and answer with a page of songs.
#[tauri::command]
pub async fn bili_search_songs(
    query: String,
    offset: Option<usize>,
    limit: Option<usize>,
) -> Result<SongPage, CommandError> {
    let query = query.trim();
    if query.is_empty() {
        return Err(CommandError::validation("请输入搜索关键词"));
    }
    let limit = limit.unwrap_or(PAGE_SIZE).clamp(1, 50);
    let offset = offset.unwrap_or(0);

    let page = soso_page(query, offset, limit)
        .await
        .map_err(CommandError::validation)?;

    let songs: Vec<CatalogSong> = page
        .songs
        .into_iter()
        .map(|song| CatalogSong {
            id: song_id(&song),
            name: song.name,
            artist: song.artist,
            album: song.album,
            duration_seconds: song.duration,
            cover_url: song.cover,
        })
        .collect();

    Ok(SongPage {
        has_more: page.has_more,
        total: page.total,
        next_offset: offset + songs.len(),
        songs,
    })
}

/// Resolve the uploads for one catalogue song.
///
/// Takes the song's own fields rather than an id, because the client already has
/// them: a second catalogue round trip to look up what it just sent would be
/// wasted latency.
#[tauri::command]
pub async fn bili_song_versions(
    bilibili: State<'_, BilibiliProvider>,
    name: String,
    artist: String,
    duration_seconds: f64,
) -> Result<SongVersions, CommandError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(CommandError::validation("缺少歌名"));
    }
    let song = MusicSong {
        id: 0,
        name: name.to_owned(),
        artist: artist.trim().to_owned(),
        album: None,
        cover: None,
        duration: duration_seconds,
    };
    let keyword = search_keyword(name, &song.artist);

    let hits = bilibili
        .search(&keyword, 1, VERSION_PAGE_SIZE)
        .await
        .map(|page| page.items)
        .map_err(CommandError::bilibili)?;

    let group = group_uploads(&song, hits);
    Ok(SongVersions {
        song: CatalogSong {
            id: song_id(&song),
            name: song.name,
            artist: song.artist,
            album: None,
            duration_seconds: song.duration,
            cover_url: group.as_ref().map(|group| group.cover_url.clone()),
        },
        group,
        searched: vec![keyword],
    })
}

/// The Bilibili search for one song.
///
/// The artist is included only when there is one: a bare title matches every
/// cover of it, which floods the version list.
fn search_keyword(name: &str, artist: &str) -> String {
    if artist.is_empty() {
        name.to_owned()
    } else {
        format!("{artist} {name}")
    }
}

/// A stable id for a catalogue song.
///
/// Artist, name and length together: two songs can share a name, and the length
/// separates the studio take from a live one without depending on a catalogue
/// field that may be missing.
fn song_id(song: &MusicSong) -> String {
    format!("{}:{}:{}", song.artist, song.name, song.duration.round() as i64)
}

/// Score and group the uploads for one song.
fn group_uploads(song: &MusicSong, hits: Vec<SearchItem>) -> Option<SongGroup> {
    if hits.is_empty() {
        return None;
    }
    let target = ScoreTarget {
        title: song.name.clone(),
        artist: song.artist.clone(),
        duration_seconds: song.duration,
    };
    let candidates: Vec<ScoreCandidate> = hits
        .iter()
        .filter(|item| item.duration_seconds > 0)
        .map(|item| ScoreCandidate {
            bvid: item.bvid.clone(),
            title: item.title.clone(),
            uploader_name: item.uploader_name.clone(),
            duration_seconds: item.duration_seconds,
            play_count: item.play_count,
            type_id: item.type_id,
        })
        .collect();
    if candidates.is_empty() {
        return None;
    }
    let mut group = group_song(candidates, &target, &song.name);
    let covers: HashMap<&str, &str> = hits
        .iter()
        .map(|item| (item.bvid.as_str(), item.cover_url.as_str()))
        .collect();
    for version in &mut group.versions {
        if let Some(cover) = covers.get(version.bvid.as_str()) {
            version.cover_url = (*cover).to_owned();
        }
    }
    if group.cover_url.is_empty() {
        group.cover_url = group
            .versions
            .get(group.best)
            .map(|version| version.cover_url.clone())
            .unwrap_or_default();
    }
    Some(group)
}

/// Recognise a singer in the query, so the song list can say so.
///
/// "杨千嬅" is both a singer and a song title, and the song result for it is
/// usually the wrong answer: someone typing an artist name wants that artist's
/// catalogue. This asks the suggestion service — fast, small, and the only
/// endpoint that exposes singers — and reports the match so the client can offer
/// the singer's songs first and mention the same-named song underneath.
///
/// The lookup is deliberately a *signal*, not a second search: it answers in a few
/// hundred milliseconds and never blocks the song list.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SingerMatch {
    pub name: String,
    /// Catalogue id, kept so a future singer page can use it.
    pub mid: String,
    /// How many songs the catalogue has for this singer, when it says.
    pub song_count: usize,
}

#[tauri::command]
pub async fn bili_singer_lookup(keyword: String) -> Result<Option<SingerMatch>, CommandError> {
    let keyword = keyword.trim();
    if keyword.is_empty() || keyword.chars().count() > 40 {
        return Ok(None);
    }
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(3))
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .map_err(|_| CommandError::validation("无法建立到曲库的连接"))?;

    #[derive(serde::Deserialize)]
    struct Envelope {
        #[serde(default)]
        data: Data,
    }
    #[derive(serde::Deserialize, Default)]
    struct Data {
        #[serde(default)]
        singer: Section,
    }
    #[derive(serde::Deserialize, Default)]
    struct Section {
        #[serde(default)]
        itemlist: Vec<Entry>,
    }
    #[derive(serde::Deserialize)]
    struct Entry {
        #[serde(default)]
        name: String,
        #[serde(default)]
        mid: String,
    }

    let response = client
        .get("https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg")
        .query(&[("key", keyword), ("format", "json")])
        .header("Referer", "https://y.qq.com/")
        .send()
        .await
        .map_err(|_| CommandError::validation("曲库暂时不可用"))?;
    let envelope: Envelope = response
        .json()
        .await
        .map_err(|_| CommandError::validation("曲库返回了无法解析的数据"))?;

    // An exact name match only: a suggestion that merely contains the query would
    // hijack searches for song titles that happen to be substrings of a singer.
    let exact = envelope
        .data
        .singer
        .itemlist
        .into_iter()
        .find(|entry| entry.name == keyword && !entry.mid.is_empty());
    let Some(entry) = exact else {
        return Ok(None);
    };
    /*
      Only report a singer when the same words are *also* a song.

      "周杰伦" is a singer and nothing else — offering "只看 TA 的歌" under his song
      list says nothing the list does not already show, and made every search look
      like a missed singer. The offer is only useful for the genuinely ambiguous
      case, "杨千嬅" the singer versus "杨千嬅" the song, and that is what this
      checks: does the same query also return a song carrying that exact title.
    */
    let page = soso_page(&entry.name, 0, 12).await;
    let song_count = page.as_ref().map(|page| page.total).unwrap_or(0);
    let is_also_a_song = page
        .as_ref()
        .map(|page| page.songs.iter().any(|song| song.name == entry.name))
        .unwrap_or(false);
    if !is_also_a_song {
        return Ok(None);
    }
    Ok(Some(SingerMatch {
        name: entry.name,
        mid: entry.mid,
        song_count,
    }))
}

/// Catalogue-backed suggestions for the search box.
#[tauri::command]
pub async fn bili_song_suggestions(
    keyword: String,
    limit: Option<usize>,
) -> Result<Vec<String>, CommandError> {
    let keyword = keyword.trim();
    if keyword.is_empty() || keyword.chars().count() > 80 {
        return Ok(Vec::new());
    }
    let limit = limit.unwrap_or(8).clamp(1, 20);
    let page = soso_page(keyword, 0, limit)
        .await
        .map_err(CommandError::validation)?;
    // Two suggestions that search the same song are noise in a dropdown.
    let mut seen = std::collections::HashSet::new();
    Ok(page
        .songs
        .into_iter()
        .filter(|song| seen.insert(format!("{}:{}", song.artist, song.name)))
        .map(|song| {
            if song.artist.is_empty() {
                song.name
            } else {
                format!("{} {}", song.name, song.artist)
            }
        })
        .collect())
}

/// One catalogue page, with the paging facts the client needs.
pub struct CataloguePage {
    pub songs: Vec<MusicSong>,
    pub has_more: bool,
    pub total: usize,
}

/// Run the catalogue stage alone, for tests.
pub async fn catalog_probe(query: &str, offset: usize, limit: usize) -> Result<CataloguePage, String> {
    soso_page(query, offset, limit).await
}

/// Fetch one page of catalogue search results.
async fn soso_page(query: &str, offset: usize, limit: usize) -> Result<CataloguePage, String> {
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(6))
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|_| "无法建立到曲库的连接".to_owned())?;
    soso_search(&client, query, offset, limit).await
}

/// One page of catalogue search results.
///
/// `p` is 1-based and `n` is the page size, so an offset has to be turned into a
/// page number. `offset` is rounded down to the page boundary; the caller's
/// paging always steps by the same size, so this is exact in practice.
async fn soso_search(
    client: &reqwest::Client,
    query: &str,
    offset: usize,
    limit: usize,
) -> Result<CataloguePage, String> {
    #[derive(serde::Deserialize)]
    struct Envelope {
        #[serde(default)]
        code: i64,
        #[serde(default)]
        data: Data,
    }
    #[derive(serde::Deserialize, Default)]
    struct Data {
        #[serde(default)]
        song: Songs,
    }
    #[derive(serde::Deserialize, Default)]
    struct Songs {
        #[serde(default)]
        list: Vec<Row>,
        #[serde(default)]
        totalnum: usize,
        #[serde(default)]
        curnum: usize,
    }
    #[derive(serde::Deserialize)]
    struct Row {
        #[serde(default)]
        songid: i64,
        /// `new_json=1` shape: the id is `mid`, the title is `name`.
        #[serde(default)]
        mid: String,
        #[serde(default)]
        name: String,
        /// `new_json=1` shape: album is an object, not a pair of flat fields.
        #[serde(default)]
        album: Album,
        /// Flat shape (`songname` / `albumname` / `albummid`) used when
        /// `new_json` is not set. Both are accepted so the parser does not depend
        /// on which query flag the caller happened to use.
        #[serde(default)]
        songname: String,
        #[serde(default)]
        albumname: String,
        #[serde(default)]
        albummid: String,
        /// Seconds. Zero for the odd entry the catalogue does not time.
        #[serde(default, deserialize_with = "number_or_string")]
        interval: f64,
        #[serde(default)]
        singer: Vec<Singer>,
    }
    #[derive(serde::Deserialize, Default)]
    struct Album {
        #[serde(default)]
        name: String,
        #[serde(default)]
        mid: String,
    }
    #[derive(serde::Deserialize)]
    struct Singer {
        #[serde(default)]
        name: String,
    }

    /// The row's title, whichever shape it arrived in.
    fn row_name(row: &Row) -> String {
        // `name` is the `new_json` field; `songname` the flat one.
        if !row.name.is_empty() {
            row.name.clone()
        } else {
            row.songname.clone()
        }
    }

    /// The row's album name, whichever shape it arrived in.
    fn row_album_name(row: &Row) -> String {
        if !row.album.name.is_empty() {
            row.album.name.clone()
        } else {
            row.albumname.clone()
        }
    }

    /// The row's album mid, whichever shape it arrived in.
    fn row_album_mid(row: &Row) -> String {
        if !row.album.mid.is_empty() {
            row.album.mid.clone()
        } else {
            row.albummid.clone()
        }
    }

    /// `interval` arrives as a number here and as a string elsewhere; accept both
    /// rather than losing the field on one shape.
    fn number_or_string<'de, D>(deserializer: D) -> Result<f64, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        use serde::Deserialize;
        let value = serde_json::Value::deserialize(deserializer)?;
        Ok(match value {
            serde_json::Value::Number(number) => number.as_f64().unwrap_or_default(),
            serde_json::Value::String(text) => text.parse().unwrap_or_default(),
            _ => 0.0,
        })
    }

    let page = offset / limit + 1;
    // The endpoint answers 500 roughly two times in five, and the failure is
    // transient: the same request succeeds on the next try. Without a retry a
    // perfectly good query shows "曲库里没有找到", which is indistinguishable from
    // a real miss and makes the search look broken.
    let mut attempt = 0;
    let envelope: Envelope = loop {
        attempt += 1;
        let response = client
            .get("https://c.y.qq.com/soso/fcgi-bin/client_search_cp")
            .query(&[
                ("w", query),
                ("format", "json"),
                ("n", &limit.to_string()),
                ("p", &page.to_string()),
                /*
                  No `new_json`. It costs about a second of extra latency, and it
                  renames every field the parser reads (`songname` → `name`,
                  `albummid` → `album.mid`). The flat format carries the album mid
                  already, so there is nothing to gain by asking for the verbose
                  one.
                */
            ])
            .header("Referer", "https://y.qq.com/")
            .send()
            .await;
        let retry = match response {
            Ok(response) if response.status().is_success() => {
                match response.json::<Envelope>().await {
                    Ok(envelope) => break envelope,
                    // A body that will not parse is a transient fault too: the
                    // error page is HTML, not JSON.
                    Err(_) => true,
                }
            }
            // 5xx and connection errors are worth retrying; 4xx is not.
            Ok(response) => response.status().is_server_error(),
            Err(error) => error.is_timeout() || error.is_connect() || error.is_request(),
        };
        if !retry || attempt >= 2 {
            return Err(if retry {
                "曲库暂时不可用，请稍后重试"
            } else {
                "曲库拒绝了这次查询"
            }
            .to_owned());
        }
        // Short backoff: the failure clears in under a second in practice.
        tokio::time::sleep(std::time::Duration::from_millis(220 * attempt as u64)).await;
    };
    if envelope.code != 0 {
        return Err("曲库拒绝了这次查询".to_owned());
    }

    let total = envelope.data.song.totalnum;
    let fetched = envelope.data.song.curnum;
    let songs: Vec<MusicSong> = envelope
        .data
        .song
        .list
        .into_iter()
        // The filter and the mapping both go through the shape-agnostic helpers:
        // checking `songname` alone dropped every row from a `new_json` answer.
        .filter(|row| !row_name(row).is_empty())
        .map(|row| {
            let artist = row
                .singer
                .iter()
                .map(|singer| singer.name.as_str())
                .filter(|name| !name.is_empty())
                .collect::<Vec<_>>()
                .join(" / ");
            let album_mid = row_album_mid(&row);
            let album_name = row_album_name(&row);
            let cover = if album_mid.is_empty() || album_mid.len() >= 40 {
                None
            } else {
                Some(format!(
                    "https://y.qq.com/music/photo_new/T002R300x300M000{}.jpg",
                    album_mid
                ))
            };
            MusicSong {
                id: row.songid,
                name: strip_highlight(&row_name(&row)),
                artist: strip_highlight(&artist),
                album: (!album_name.is_empty()).then(|| strip_highlight(&album_name)),
                cover,
                duration: row.interval,
            }
        })
        .collect();

    // "More" is decided by the catalogue, not by whether this page came back
    // full: a short last page must not leave a pager pointing at nothing.
    let consumed = offset + fetched.max(songs.len());
    let has_more = if total > 0 {
        consumed < total
    } else {
        songs.len() >= limit
    };

    Ok(CataloguePage {
        songs,
        has_more,
        total: if total > 0 { total } else { consumed },
    })
}

/// Remove the `<em>` highlight markup the search puts around matched words.
fn strip_highlight(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut inside = false;
    for ch in text.chars() {
        match ch {
            '<' => inside = true,
            '>' => inside = false,
            _ if !inside => out.push(ch),
            _ => {}
        }
    }
    out.trim().to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn song(name: &str, artist: &str, duration: f64) -> MusicSong {
        MusicSong {
            id: 1,
            name: name.into(),
            artist: artist.into(),
            album: Some("专辑".into()),
            cover: Some("https://cover/1.jpg".into()),
            duration,
        }
    }

    fn item(bvid: &str, title: &str, uploader: &str, duration: u64) -> SearchItem {
        SearchItem {
            published_at: None,
            bvid: bvid.into(),
            title: title.into(),
            uploader_name: uploader.into(),
            uploader_id: 1,
            cover_url: format!("https://cover/{bvid}.jpg"),
            duration_seconds: duration,
            play_count: 1000,
            description: String::new(),
            type_id: Some(193),
        }
    }

    #[test]
    fn a_song_id_separates_two_songs_with_the_same_name() {
        let studio = song("发如雪", "周杰伦", 299.0);
        let live = song("发如雪", "周杰伦", 366.0);
        assert_ne!(song_id(&studio), song_id(&live));
    }

    #[test]
    fn the_search_keyword_leads_with_the_artist_when_there_is_one() {
        assert_eq!(search_keyword("发如雪", "周杰伦"), "周杰伦 发如雪");
        assert_eq!(search_keyword("发如雪", ""), "发如雪");
    }

    #[test]
    fn the_catalogue_duration_is_the_grouping_anchor() {
        let hits = vec![
            item("BVgood", "发如雪 周杰伦", "周杰伦", 299),
            item("BVclip", "发如雪 片段", "某人", 90),
        ];
        let group = group_uploads(&song("发如雪", "周杰伦", 299.0), hits).expect("a group");
        assert_eq!(group.versions[group.best].bvid, "BVgood");
        assert!(group.versions[group.best].why.iter().any(|why| why == "时长精确"));
    }

    #[test]
    fn a_song_with_no_uploads_has_no_group() {
        assert!(group_uploads(&song("冷门歌", "某人", 200.0), Vec::new()).is_none());
    }

    #[test]
    fn uploads_with_only_zero_durations_produce_no_group() {
        let hits = vec![item("BVzero", "发如雪", "某人", 0)];
        assert!(group_uploads(&song("发如雪", "周杰伦", 299.0), hits).is_none());
    }

    #[test]
    fn covers_are_copied_onto_the_versions() {
        let hits = vec![item("BVgood", "发如雪", "周杰伦", 299)];
        let group = group_uploads(&song("发如雪", "周杰伦", 299.0), hits).expect("a group");
        assert_eq!(group.versions[0].cover_url, "https://cover/BVgood.jpg");
        assert_eq!(group.cover_url, "https://cover/BVgood.jpg");
    }

    #[test]
    fn highlight_markup_is_stripped() {
        assert_eq!(strip_highlight("<em>发如雪</em>"), "发如雪");
        assert_eq!(strip_highlight("周<em>杰伦</em>"), "周杰伦");
    }
}
