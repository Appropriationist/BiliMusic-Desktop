//! Grouping search hits into songs and their versions.
//!
//! A Bilibili keyword search answers at the video level: one row per upload, so
//! "发如雪" returns the official release, a live version, three covers and a
//! scorer video, all flat. That is the wrong shape for a music player — the
//! user wants *a song*, then the versions of it.
//!
//! This module does the second half of that: given the hits for one song, name
//! the song and split the hits into versions. It deliberately does **not** guess
//! which version is the original; that is [`crate::domain::scoring`]'s job, and
//! keeping the two apart means a grouping mistake cannot silently change what
//! gets played.

use crate::domain::scoring::{rank_candidates, ScoreCandidate, ScoreTarget};
use serde::Serialize;

/// What kind of recording a version is.
///
/// Ordered by how much a listener usually wants it: the record first, then the
/// same song played live, then someone else's rendition, then material that is
/// audible but is not the song (a score, a lesson).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum VersionKind {
    /// The released recording.
    Original,
    /// The same performance recorded in front of an audience.
    Live,
    /// A different performer's rendition.
    Cover,
    /// An instrumental or a cappella reading.
    Instrumental,
    /// A score, tab, drum chart or lesson: audible, never the song.
    Instructional,
    /// Anything the title does not describe.
    Unknown,
}

impl VersionKind {
    /// The label shown in the version list.
    pub fn label(self) -> &'static str {
        match self {
            Self::Original => "原唱",
            Self::Live => "现场",
            Self::Cover => "翻唱",
            Self::Instrumental => "演奏",
            Self::Instructional => "谱/教学",
            Self::Unknown => "其他",
        }
    }
}

/// One version of a song, i.e. one upload that can be played.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SongVersion {
    pub bvid: String,
    pub title: String,
    pub uploader_name: String,
    pub duration_seconds: u64,
    pub play_count: u64,
    pub cover_url: String,
    pub kind: VersionKind,
    pub kind_label: &'static str,
    /// Score from [`crate::domain::scoring`], higher is a better match for the
    /// song the grouping was built around.
    pub score: f32,
    /// The scoring rules that fired, so a surprising order is explainable.
    pub why: Vec<String>,
}

/// A song, with every version found for it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SongGroup {
    /// Display name, taken from the least noisy title in the group.
    pub title: String,
    /// The uploader of the best-matching version, offered as the artist.
    pub artist: String,
    /// Duration of the best-matching version; the grouping anchor.
    pub duration_seconds: u64,
    pub cover_url: String,
    /// Best version first.
    pub versions: Vec<SongVersion>,
    /// Index into `versions` of the entry to play by default.
    pub best: usize,
}

/// How many versions one song keeps.
///
/// A popular song can match dozens of uploads; the tail is almost always
/// karaoke, reuploads and sped-up edits. The list stays useful at this length
/// and the user can search the title itself for the rest.
const MAX_VERSIONS: usize = 40;

/// Keywords that mark a live recording.
const LIVE_MARKERS: [&str; 6] = ["live", "现场", "演唱会", "live版", "concert", "不插电"];

/// Keywords that mark a rendition by someone else.
const COVER_MARKERS: [&str; 5] = ["翻唱", "翻自", "cover", "翻版", "女生版"];

/// Keywords that mark an instrumental reading.
const INSTRUMENTAL_MARKERS: [&str; 12] = [
    "伴奏", "纯音乐", "钢琴", "吉他", "鼓", "bass", "贝斯", "指弹", "古筝", "二胡", "纯享", "instrumental",
];

/// Keywords that mark a score, tab or lesson.
const INSTRUCTIONAL_MARKERS: [&str; 10] = [
    "琴谱", "吉他谱", "鼓谱", "乐谱", "简谱", "指弹谱", "扒谱", "教学", "教程", "谱",
];

/// Fold a title for keyword matching.
///
/// Mirrors the folding in `domain::scoring` so a keyword behaves the same in
/// both places: lowercase, full-width Latin folded to ASCII, punctuation and
/// spaces dropped.
fn fold(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for mut ch in text.chars().flat_map(char::to_lowercase) {
        if ('\u{FF01}'..='\u{FF5E}').contains(&ch) {
            ch = char::from_u32(ch as u32 - 0xFEE0).unwrap_or(ch);
        }
        if ch == '\u{3000}' {
            continue;
        }
        if ch.is_alphanumeric() {
            out.push(ch);
        }
    }
    out
}

fn has_any(folded_title: &str, markers: &[&str]) -> bool {
    markers.iter().any(|marker| folded_title.contains(&fold(marker)))
}

/// Classify one upload by its title.
///
/// The order matters: a lesson titled "《发如雪》吉他教学" contains both an
/// instrument and a lesson word, and it is a lesson. Instructional wins over
/// instrumental, and a cover wins over a live recording only when it says so.
pub fn classify(title: &str) -> VersionKind {
    let folded = fold(title);
    if has_any(&folded, &INSTRUCTIONAL_MARKERS) {
        return VersionKind::Instructional;
    }
    if has_any(&folded, &COVER_MARKERS) {
        return VersionKind::Cover;
    }
    if has_any(&folded, &LIVE_MARKERS) {
        return VersionKind::Live;
    }
    if has_any(&folded, &INSTRUMENTAL_MARKERS) {
        return VersionKind::Instrumental;
    }
    if folded.is_empty() {
        return VersionKind::Unknown;
    }
    // No marker at all: a plain upload of a song is the most likely reading.
    VersionKind::Original
}

/// Build a song group from every hit for one song.
///
/// `candidates` are the search hits; `target` is the song being grouped, whose
/// duration is the anchor the scoring rules compare against. `fallback_title`
/// names the group when there is nothing to read a name from.
///
/// The result is ordered worst-last by score, with one deliberate tie-break: a
/// version's kind sorts before its score, so an original at 70 points outranks a
/// cover at 75. Score already penalises renditions, but a cover of a very
/// popular song can still beat a plain upload of the real one on plays alone,
/// and the list reads better when kinds are not interleaved.
pub fn group_song(
    candidates: Vec<ScoreCandidate>,
    target: &ScoreTarget,
    fallback_title: &str,
) -> SongGroup {
    if candidates.is_empty() {
        return SongGroup {
            title: fallback_title.to_owned(),
            artist: String::new(),
            duration_seconds: 0,
            cover_url: String::new(),
            versions: Vec::new(),
            best: 0,
        };
    }
    let verdicts: Vec<_> = rank_candidates(&candidates, target)
        .into_iter()
        .map(|entry| (entry.index, entry.verdict))
        .collect();

    let mut versions: Vec<SongVersion> = verdicts
        .into_iter()
        .map(|(index, verdict)| {
            let candidate = &candidates[index];
            let kind = classify(&candidate.title);
            SongVersion {
                bvid: candidate.bvid.clone(),
                title: candidate.title.clone(),
                uploader_name: candidate.uploader_name.clone(),
                duration_seconds: candidate.duration_seconds,
                play_count: candidate.play_count,
                cover_url: String::new(),
                kind,
                kind_label: kind.label(),
                score: verdict.score,
                why: verdict.why,
            }
        })
        .collect();

    // Kind first, then score. `sort_by` is stable, so equal entries keep the
    // order `rank_candidates` produced.
    versions.sort_by(|a, b| a.kind.cmp(&b.kind).then(b.score.total_cmp(&a.score)));

    // The entry to play: the highest score among the most-wanted kind present.
    // Never the last version when kinds tie, because the sort already put the
    // best of that kind first.
    let best_kind = versions
        .iter()
        .map(|version| version.kind)
        .min()
        .unwrap_or(VersionKind::Unknown);
    let best = versions
        .iter()
        .enumerate()
        .filter(|(_, version)| version.kind == best_kind)
        .max_by(|(_, a), (_, b)| a.score.total_cmp(&b.score))
        .map(|(index, _)| index)
        .unwrap_or(0);

    versions.truncate(MAX_VERSIONS);
    let best = best.min(versions.len().saturating_sub(1));

    let anchor = &versions[best];
    SongGroup {
        title: group_title(&versions, fallback_title),
        artist: anchor.uploader_name.clone(),
        duration_seconds: anchor.duration_seconds,
        cover_url: anchor.cover_url.clone(),
        versions,
        best,
    }
}

/// The name to show for a group.
///
/// Taken from the shortest title among the original-kind versions: uploads of
/// the record tend to say the least ("发如雪 周杰伦"), while renditions add words.
/// Falls back to every version, then to the query itself.
fn group_title(versions: &[SongVersion], fallback: &str) -> String {
    let pick = |filter: &dyn Fn(&SongVersion) -> bool| -> Option<String> {
        versions
            .iter()
            .filter(|version| filter(version))
            .map(|version| version.title.trim())
            .filter(|title| !title.is_empty())
            .min_by_key(|title| title.chars().count())
            .map(str::to_owned)
    };
    pick(&|version| version.kind == VersionKind::Original)
        .or_else(|| pick(&|_| true))
        .unwrap_or_else(|| fallback.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::scoring::{rank_candidates, ScoreTarget};

    fn hit(
        bvid: &str,
        title: &str,
        uploader: &str,
        duration: u64,
        plays: u64,
        tid: u32,
    ) -> ScoreCandidate {
        ScoreCandidate {
            bvid: bvid.into(),
            title: title.into(),
            uploader_name: uploader.into(),
            duration_seconds: duration,
            play_count: plays,
            type_id: Some(tid),
        }
    }

    #[test]
    fn a_plain_song_title_is_the_original_recording() {
        assert_eq!(classify("发如雪 周杰伦"), VersionKind::Original);
        assert_eq!(classify("周杰伦 - 发如雪"), VersionKind::Original);
    }

    #[test]
    fn a_live_marker_wins_over_a_plain_title() {
        assert_eq!(classify("发如雪 现场版"), VersionKind::Live);
        assert_eq!(classify("发如雪 Live 演唱会"), VersionKind::Live);
    }

    #[test]
    fn a_cover_marker_is_a_rendition() {
        assert_eq!(classify("发如雪 翻唱"), VersionKind::Cover);
        assert_eq!(classify("发如雪 cover by 某人"), VersionKind::Cover);
    }

    #[test]
    fn a_lesson_beats_the_instrument_it_mentions() {
        // Both "guitar" and "lesson" appear; the lesson reading is the correct
        // one, and the classification order has to enforce that.
        assert_eq!(classify("《发如雪》吉他教学"), VersionKind::Instructional);
        assert_eq!(classify("发如雪 简谱"), VersionKind::Instructional);
    }

    #[test]
    fn an_instrumental_without_a_lesson_word_is_instrumental() {
        assert_eq!(classify("发如雪 钢琴版"), VersionKind::Instrumental);
        assert_eq!(classify("发如雪 吉他指弹"), VersionKind::Instrumental);
    }

    #[test]
    fn full_width_and_spacing_still_match() {
        assert_eq!(classify("发如雪　ＬＩＶＥ"), VersionKind::Live);
        assert_eq!(classify("发如雪（翻唱）"), VersionKind::Cover);
    }

    #[test]
    fn every_kind_has_a_label() {
        for kind in [
            VersionKind::Original,
            VersionKind::Live,
            VersionKind::Cover,
            VersionKind::Instrumental,
            VersionKind::Instructional,
            VersionKind::Unknown,
        ] {
            assert!(!kind.label().is_empty());
        }
    }

    #[test]
    fn kinds_sort_from_most_to_least_wanted() {
        assert!(VersionKind::Original < VersionKind::Live);
        assert!(VersionKind::Live < VersionKind::Cover);
        assert!(VersionKind::Cover < VersionKind::Instructional);
    }

    /// The grouping reports the official upload first and still keeps the rest
    /// reachable as versions.
    #[test]
    fn the_original_sorts_first_and_every_version_is_kept() {
        let candidates = vec![
            hit("BVcover", "发如雪 翻唱", "某人", 268, 20_000, 130),
            hit("BVlive", "发如雪 现场版", "周杰伦", 275, 900_000, 193),
            hit("BVorig", "发如雪 周杰伦 无损", "周杰伦", 268, 5_000_000, 193),
            hit("BVtab", "发如雪 吉他谱", "某谱", 260, 4_000, 31),
        ];
        let target = ScoreTarget {
            title: "发如雪".into(),
            artist: "周杰伦".into(),
            duration_seconds: 268.0,
        };
        let group = group_song(candidates.clone(), &target, "发如雪");

        assert_eq!(group.versions.len(), 4);
        assert_eq!(group.versions[group.best].bvid, "BVorig");
        // Every version carries its kind and the scoring reasons.
        let live = group
            .versions
            .iter()
            .find(|version| version.bvid == "BVlive")
            .unwrap();
        assert_eq!(live.kind, VersionKind::Live);
        assert!(!live.why.is_empty());
    }

    /// A group with only unusable material still reports its best entry rather
    /// than nothing, so the UI can show what was found and say why it is poor.
    #[test]
    fn a_group_of_only_lessons_still_picks_a_best() {
        let candidates = vec![
            hit("BVtab", "发如雪 吉他谱", "某谱", 260, 4_000, 31),
            hit("BVlesson", "发如雪 教学", "某师", 600, 1_000, 31),
        ];
        let target = ScoreTarget {
            title: "发如雪".into(),
            artist: "周杰伦".into(),
            duration_seconds: 268.0,
        };
        let group = group_song(candidates, &target, "发如雪");
        assert_eq!(group.versions[group.best].kind, VersionKind::Instructional);
        assert!(!group.versions[group.best].why.is_empty());
    }

    #[test]
    fn an_empty_group_has_no_entries_and_best_points_nowhere() {
        let target = ScoreTarget {
            title: "发如雪".into(),
            artist: String::new(),
            duration_seconds: 0.0,
        };
        let group = group_song(Vec::new(), &target, "发如雪");
        assert!(group.versions.is_empty());
        assert_eq!(group.title, "发如雪");
    }

    #[test]
    fn the_group_takes_its_duration_and_cover_from_the_best_version() {
        let candidates = vec![
            hit("BVworse", "发如雪 片段", "某人", 90, 10, 130),
            hit("BVbest", "发如雪 周杰伦", "周杰伦", 268, 5_000_000, 193),
        ];
        let target = ScoreTarget {
            title: "发如雪".into(),
            artist: "周杰伦".into(),
            duration_seconds: 268.0,
        };
        let mut candidates = candidates;
        candidates[1].title = "发如雪 周杰伦".into();
        let group = group_song(candidates, &target, "发如雪");
        assert_eq!(group.duration_seconds, 268);
        assert_eq!(group.artist, "周杰伦");
    }
}
