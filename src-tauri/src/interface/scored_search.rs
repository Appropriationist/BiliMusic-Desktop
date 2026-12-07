//! Scored search over Bilibili.
//!
//! The ordinary `bili_search` command returns the platform's own ordering. That
//! is the right thing for a video browser, but not for picking the original
//! track: a keyword like "处处吻 杨千嬅" comes back as hundreds of covers,
//! clips, speed-ups and compilations, with the official upload somewhere in the
//! middle. This command runs the same search and then re-orders the hits with
//! the scoring rules in [`crate::domain::scoring`], so the caller can adopt the
//! first entry that clears the pass threshold.
//!
//! The reference duration is the piece the score cannot work without, so the
//! caller supplies it: the catalog layer resolves it from the metadata source.

use super::error::CommandError;
use crate::domain::scoring::{rank_candidates, ScoreCandidate, ScoreTarget, ScoreVerdict};
use crate::infrastructure::providers::bilibili::{BilibiliProvider, SearchItem};
use serde::Serialize;
use tauri::State;

/// One scored hit: the untouched search row plus its verdict.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoredSearchItem {
    #[serde(flatten)]
    pub item: SearchItem,
    pub score: f32,
    pub passed: bool,
    /// Rule names that fired, so a wrong pick can be traced to the rule
    /// responsible instead of guessed at.
    pub why: Vec<String>,
}

/// A scored page. `best` is the index into `items` of the first hit that
/// cleared the threshold, which is always `0` when any hit passed because the
/// list is sorted by score.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoredSearchPage {
    pub items: Vec<ScoredSearchItem>,
    pub page: u32,
    pub page_size: u32,
    pub total: u64,
    /// `None` when no hit reached the threshold; the caller should then ask the
    /// user or retry with a wider keyword rather than adopt a wrong source.
    pub best: Option<usize>,
}

/// Search, score and sort. The raw page is searched once, so this costs no more
/// than `bili_search` beyond the in-memory sort.
#[tauri::command]
pub async fn bili_search_scored(
    provider: State<'_, BilibiliProvider>,
    keyword: String,
    // Reference duration in seconds; `0` disables the duration rules and
    // leaves the score driven by title, partition, plays and uploader.
    target_duration: Option<f64>,
    // Artist name used for the official-uploader rule.
    target_artist: Option<String>,
    page: Option<u32>,
    page_size: Option<u32>,
) -> Result<ScoredSearchPage, CommandError> {
    let keyword = keyword.trim();
    if keyword.is_empty() {
        return Err(CommandError::validation("请输入搜索关键词"));
    }
    let page = page.unwrap_or(1);
    let page_size = page_size.unwrap_or(20);
    let raw = provider
        .search(keyword, page, page_size)
        .await
        .map_err(CommandError::bilibili)?;

    let target = ScoreTarget {
        title: keyword.to_owned(),
        artist: target_artist.unwrap_or_default(),
        duration_seconds: target_duration.unwrap_or(0.0).max(0.0),
    };
    Ok(score_page(raw, &target))
}

/// Apply the scoring rules to an already fetched page. Split out from the
/// command so the ordering contract is testable without a provider.
pub(crate) fn score_page(
    raw: crate::infrastructure::providers::bilibili::SearchPage,
    target: &ScoreTarget,
) -> ScoredSearchPage {
    let candidates: Vec<ScoreCandidate> = raw
        .items
        .iter()
        .map(|item| ScoreCandidate {
            bvid: item.bvid.clone(),
            title: item.title.clone(),
            uploader_name: item.uploader_name.clone(),
            duration_seconds: item.duration_seconds,
            play_count: item.play_count,
            type_id: item.type_id,
        })
        .collect();
    let ranked = rank_candidates(&candidates, target);
    let passed = ranked.iter().any(|entry| entry.verdict.passed);

    let items = ranked
        .into_iter()
        .map(|entry| {
            let item = raw.items[entry.index].clone();
            let ScoreVerdict { score, passed, why } = entry.verdict;
            ScoredSearchItem {
                item,
                score,
                passed,
                why,
            }
        })
        .collect();

    ScoredSearchPage {
        items,
        page: raw.page,
        page_size: raw.page_size,
        total: raw.total,
        best: passed.then_some(0),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::infrastructure::providers::bilibili::SearchPage;

    fn item(title: &str, uploader: &str, duration: u64, plays: u64, tid: u32) -> SearchItem {
        SearchItem {
            published_at: None,
            bvid: format!("BV{title}"),
            title: title.into(),
            uploader_name: uploader.into(),
            uploader_id: 1,
            cover_url: String::new(),
            duration_seconds: duration,
            play_count: plays,
            description: String::new(),
            type_id: Some(tid),
        }
    }

    fn target() -> ScoreTarget {
        ScoreTarget {
            title: "处处吻".into(),
            artist: "杨千嬅".into(),
            duration_seconds: 269.0,
        }
    }

    #[test]
    fn the_original_upload_sorts_first() {
        let page = SearchPage {
            items: vec![
                item("处处吻 翻唱", "某翻唱歌手", 275, 3_000, 3),
                item("处处吻 DJ版", "DJ某人", 242, 500_000, 193),
                item("处处吻 杨千嬅 官方MV 无损", "杨千嬅", 269, 12_000_000, 193),
            ],
            page: 1,
            page_size: 20,
            total: 3,
        };
        let scored = score_page(page, &target());
        assert_eq!(scored.items[0].item.title, "处处吻 杨千嬅 官方MV 无损");
        assert!(scored.items[0].passed);
        assert_eq!(scored.best, Some(0));
        assert!(scored.items[0].score > scored.items[1].score);
    }

    #[test]
    fn a_page_of_only_bad_hits_reports_no_best() {
        let page = SearchPage {
            items: vec![
                item("处处吻 翻唱", "某人", 275, 10, 3),
                item("处处吻 片段", "某人", 100, 10, 3),
            ],
            page: 1,
            page_size: 20,
            total: 2,
        };
        let scored = score_page(page, &target());
        assert_eq!(scored.best, None);
        assert!(scored.items.iter().all(|entry| !entry.passed));
    }

    #[test]
    fn every_hit_keeps_its_why_list() {
        let page = SearchPage {
            items: vec![item("处处吻 杨千嬅 官方", "杨千嬅", 269, 1, 193)],
            page: 1,
            page_size: 20,
            total: 1,
        };
        let scored = score_page(page, &target());
        assert!(scored.items[0].why.contains(&"时长精确".to_owned()));
        assert!(scored.items[0].why.contains(&"官方UP".to_owned()));
    }

    #[test]
    fn ordering_is_stable_for_equal_scores() {
        let page = SearchPage {
            items: vec![
                item("处处吻 合集一", "某人", 5000, 0, 3),
                item("处处吻 合集二", "某人", 5000, 0, 3),
            ],
            page: 1,
            page_size: 20,
            total: 2,
        };
        let scored = score_page(page, &target());
        assert_eq!(scored.items[0].item.title, "处处吻 合集一");
        assert_eq!(scored.items[1].item.title, "处处吻 合集二");
    }
}
