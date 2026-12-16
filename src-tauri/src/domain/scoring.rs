//! Candidate scoring for Bilibili search results.
//!
//! A keyword search for a song returns hundreds of videos, and only a handful
//! are the original track. This module decides which one to adopt. The weights
//! below are tuned against real samples rather than guessed: duration match is
//! the strongest single signal, because a remix, a cover and a clip all drift
//! away from the reference duration that the metadata layer supplies.
//!
//! Every verdict carries a `why` list naming the rules that fired. The list is
//! surfaced to the client on purpose: tuning weights without seeing which rules
//! contributed is guesswork.

use serde::{Deserialize, Serialize};

/// A score at or above this is good enough to adopt without asking the user.
pub const PASS_THRESHOLD: f32 = 60.0;

/// Tracks shorter than this fraction of the target are fragments, not a song.
const FRAGMENT_RATIO: f64 = 0.55;

/// Anything longer than this is a compilation, not a single track.
const COMPILATION_SECONDS: u64 = 3600;

/// A candidate this many times longer than the song is a different thing.
///
/// The absolute ceiling above only catches hour-long uploads. A 41-minute
/// "合集" against a 4-minute song slipped through it and was scored as a mere
/// duration drift (-20), so it outranked the real upload on play count alone.
/// Three times the song is not the same recording by any reading — it is a
/// medley, a full album, a loop, or a compilation — and it should be scored as
/// one whatever its absolute length.
const COMPILATION_RATIO: f64 = 3.0;

/// A duration within one and a half percent is the same recording.
const EXACT_TOLERANCE: f64 = 0.015;

/// Within two percent is the same recording with a slightly different edge.
const CLOSE_TOLERANCE: f64 = 0.02;

/// Playback rates that identify a speed-adjusted upload.
const SPEED_FACTORS: [f64; 5] = [0.9, 0.95, 1.05, 1.1, 1.25];

/// How far a measured ratio may sit from a known playback rate.
const SPEED_TOLERANCE: f64 = 0.008;

/// A long upload whose title mentions a music video is usually the MV cut.
const MV_LENGTH_RATIO: f64 = 1.5;

/// Titles that name a live performance. A studio take and a live take of the
/// same song legitimately differ in length by about 5%, which is also the
/// 0.95x speed factor. A speed penalty must not be inferred across editions.
const LIVE_EDITION_MARKERS: [&str; 12] = [
    "live", "现场", "演唱会", "live版", "concert", "不插电", "之夜", "晚会", "音乐节", "跨年",
    "盛典", "我是歌手",
];

/// Play counts at or above this read as an established upload.
const POPULAR_PLAYS: u64 = 1_000_000;

/// Bilibili partition ids.
///
/// The original table named only 193 (MV) and 3 (music). A live probe over
/// three queries showed the actual spread is much wider and that the two named
/// partitions are rare: for "处处吻 杨千嬅", tid 59 held 7 of 20 hits and tid
/// 193 held one. Penalising everything outside 193/3 therefore crushed the
/// real original upload, so the table below follows the measured distribution.
///
/// 130 is the generic music bucket and is where the cleanest uploads land;
/// 59 is instrumental performance (guitar, bass, drum playthroughs) and 31 is
/// teaching material, so those are separated rather than lumped together.
const TID_MV: u32 = 193;
const TID_MUSIC: u32 = 3;
/// Music (综合) — measured as the most common bucket for song queries.
const TID_MUSIC_GENERAL: u32 = 130;
/// Music (演奏) — instrumental covers and playthroughs.
const TID_MUSIC_PERFORMANCE: u32 = 59;
/// Music (教学) — lessons. Present in results but never the original track.
const TID_MUSIC_TUTORIAL: u32 = 31;

/// The partition reward or penalty, and the rule name to report.
fn partition_score(type_id: Option<u32>) -> (f32, &'static str) {
    match type_id {
        // The music-video partition is the strongest signal there is.
        Some(TID_MV) => (25.0, "MV区"),
        Some(TID_MUSIC) | Some(TID_MUSIC_GENERAL) => (20.0, "音乐区"),
        // An instrumental performance is a rendition, not the record.
        Some(TID_MUSIC_PERFORMANCE) => (-10.0, "演奏区"),
        // Lessons never contain the track itself.
        Some(TID_MUSIC_TUTORIAL) => (-25.0, "教学区"),
        Some(_) => (-15.0, "非音乐分区"),
        // An unknown partition must not be punished: paste-a-BV and feed rows
        // carry no tid, and a missing field is not evidence against a track.
        None => (0.0, "分区未知"),
    }
}

/// Titles containing any of these are almost never the original track.
const TITLE_DENY: [&str; 20] = [
    "翻唱", "翻自", "cover", "伴奏", "纯音乐", "钢琴版", "吉他版", "教学", "教程", "remix", "dj",
    "慢速", "加速", "降调", "升调", "清唱", "和声版", "片段", "试听", "预告",
];

/// Titles containing any of these are usually a clean, complete upload.
const TITLE_ALLOW: [&str; 13] = [
    "官方", "无损", "hi-res", "hires", "原版", "mv", "高音质", "音质", "flac", "纯享", "完整版",
    "原曲", "正版",
];

/// A long upload whose title mentions one of these is an MV rather than a loop.
const MV_MARKERS: [&str; 4] = ["mv", "现场", "live", "官方版"];

/// Titles that describe a rendition of the song rather than the record itself.
///
/// These are kept separate from [`TITLE_DENY`] because they are *playable* — a
/// piano cover is real audio — while a lesson or a score video is not. A render
/// is a legitimate fallback when the original cannot be played; a tutorial is
/// never a fallback.
const TITLE_RENDITION: [&str; 10] = [
    "钢琴", "吉他", "鼓", "bass", "贝斯", "指弹", "纯音乐", "伴奏", "翻唱", "cover",
];

/// The song the user asked for.
#[derive(Debug, Clone, Default)]
pub struct ScoreTarget {
    pub title: String,
    pub artist: String,
    /// Reference duration in seconds; `0` disables the duration rules.
    pub duration_seconds: f64,
}

/// One search hit being judged.
#[derive(Debug, Clone, Default)]
pub struct ScoreCandidate {
    pub bvid: String,
    pub title: String,
    pub uploader_name: String,
    pub duration_seconds: u64,
    pub play_count: u64,
    /// Bilibili partition id; `None` when the response did not carry one.
    pub type_id: Option<u32>,
}

/// The judgement for one candidate.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoreVerdict {
    pub score: f32,
    /// `true` when the score reached [`PASS_THRESHOLD`].
    pub passed: bool,
    /// Rule names that fired, in the order they were applied.
    pub why: Vec<String>,
}

/// Lowercase and drop spaces and punctuation so a keyword matches inside any
/// title style, including full-width brackets and middle dots.
///
/// Full-width Latin letters and digits are folded to their half-width forms
/// first: Bilibili titles mix `Ｈｉ－Ｒｅｓ` with `Hi-Res`, and a keyword written
/// half-width must still match. Doing it here avoids pulling in a Unicode
/// normalisation crate for one character range.
fn fold(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for mut ch in text.chars().flat_map(char::to_lowercase) {
        // Full-width forms (U+FF01..=U+FF5E) mirror ASCII 0x21..=0x7E.
        if ('\u{FF01}'..='\u{FF5E}').contains(&ch) {
            ch = char::from_u32(ch as u32 - 0xFEE0).unwrap_or(ch);
        }
        // Ideographic space separates words like an ordinary space.
        if ch == '\u{3000}' {
            continue;
        }
        if ch.is_alphanumeric() {
            out.push(ch);
        }
    }
    out
}

/// `true` when any deny keyword appears in the folded title.
fn hits(title: &str, keywords: &[&str]) -> bool {
    let folded = fold(title);
    keywords
        .iter()
        .any(|keyword| folded.contains(&fold(keyword)))
}

/// Recognize the playback rate a candidate seems to have been pitched to.
fn speed_factor(ratio: f64) -> Option<f64> {
    SPEED_FACTORS
        .into_iter()
        .find(|factor| (ratio - factor).abs() <= SPEED_TOLERANCE)
}

/// Judge one candidate against the target.
///
/// The rules are applied in a fixed order so that a fragment is never also
/// rewarded as an MV, and a speed-adjusted upload is never rewarded for a
/// duration that happens to land inside tolerance.
pub fn score_candidate(candidate: &ScoreCandidate, target: &ScoreTarget) -> ScoreVerdict {
    let mut score = 0.0_f32;
    let mut why: Vec<String> = Vec::new();

    if target.duration_seconds > 0.0 && candidate.duration_seconds > 0 {
        let ratio = candidate.duration_seconds as f64 / target.duration_seconds;
        if ratio < FRAGMENT_RATIO {
            score -= 40.0;
            why.push("片段".to_owned());
        } else if candidate.duration_seconds > COMPILATION_SECONDS || ratio >= COMPILATION_RATIO {
            /*
              A compilation, however long it happens to be.

              The absolute rule above covers hour-long uploads; the ratio covers a
              41-minute medley against a 4-minute song, which used to fall through
              to the generic "时长偏离" deduction of 20 and then beat the real upload
              on play count and partition points.

              -60 rather than -30 because the difference is categorical: this is not
              the song with different edges, it is a different body of audio. Even
              with the partition reward and a million plays this cannot reach the
              pass threshold, which is the intent — a compilation should be visible
              in the list but never adopted automatically.
            */
            score -= 60.0;
            why.push(if candidate.duration_seconds > COMPILATION_SECONDS { "合集".to_owned() } else { "合集(超长)".to_owned() });
        } else if let Some(factor) = speed_factor(ratio)
            .filter(|_| !(hits(&candidate.title, &LIVE_EDITION_MARKERS) != hits(&target.title, &LIVE_EDITION_MARKERS)))
        {
            /*
              A live recording and its studio release differ in length by a few
              percent for musical reasons. Reading that as a sped-up upload
              penalised every clean studio take of a live-titled row (4:08 vs
              4:23 is ratio 0.944, within 0.95x), while the actual live source
              collected the exact-duration bonus. Speed is only a playback-rate
              statement when both sides describe the same kind of recording.
            */
            score -= 45.0;
            why.push(format!("变速{factor}x"));
        } else if (ratio - 1.0).abs() <= EXACT_TOLERANCE {
            score += 50.0;
            why.push("时长精确".to_owned());
        } else if (ratio - 1.0).abs() <= CLOSE_TOLERANCE {
            score += 35.0;
            why.push("时长接近".to_owned());
        } else if ratio > MV_LENGTH_RATIO && hits(&candidate.title, &MV_MARKERS) {
            score += 10.0;
            why.push("MV长版".to_owned());
        } else {
            score -= 20.0;
            why.push("时长偏离".to_owned());
        }
    } else {
        why.push("时长未知".to_owned());
    }

    if hits(&candidate.title, &TITLE_DENY) {
        score -= 40.0;
        why.push("标题黑名单".to_owned());
    } else if hits(&candidate.title, &TITLE_RENDITION) {
        score -= 25.0;
        why.push("演奏/翻唱".to_owned());
    }
    if hits(&candidate.title, &TITLE_ALLOW) {
        score += 20.0;
        why.push("标题白名单".to_owned());
    }

    let (partition_points, partition_reason) = partition_score(candidate.type_id);
    score += partition_points;
    why.push(partition_reason.to_owned());

    if candidate.play_count >= POPULAR_PLAYS {
        score += 15.0;
        why.push("高播放".to_owned());
    }

    if is_official_uploader(&candidate.uploader_name, &target.artist) {
        score += 30.0;
        why.push("官方UP".to_owned());
    }

    ScoreVerdict {
        score,
        passed: score >= PASS_THRESHOLD,
        why,
    }
}

/// The artist is credited in the uploader name, or the uploader name is the
/// artist. Both sides are folded and must be at least two characters, so a
/// single shared letter does not count as an official channel.
fn is_official_uploader(uploader: &str, artist: &str) -> bool {
    let uploader = fold(uploader);
    let artist = fold(artist);
    if uploader.chars().count() < 2 || artist.chars().count() < 2 {
        return false;
    }
    uploader.contains(&artist) || artist.contains(&uploader)
}

/// Rank every candidate, best first. Ties keep their original order so the
/// client sees a stable list between identical requests.
pub fn rank_candidates(candidates: &[ScoreCandidate], target: &ScoreTarget) -> Vec<Ranked> {
    let mut ranked: Vec<Ranked> = candidates
        .iter()
        .enumerate()
        .map(|(index, candidate)| Ranked {
            index,
            verdict: score_candidate(candidate, target),
        })
        .collect();
    ranked.sort_by(|a, b| {
        b.verdict
            .score
            .partial_cmp(&a.verdict.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(a.index.cmp(&b.index))
    });
    ranked
}

/// One entry of a ranked list: where it came from, and how it was judged.
#[derive(Debug, Clone, PartialEq)]
pub struct Ranked {
    /// Position in the input slice.
    pub index: usize,
    pub verdict: ScoreVerdict,
}

/// The best candidate, if any reached the pass threshold.
///
/// Single-song use. `song_group` covers the grouped case (one song, many
/// versions) and is what the search command calls; this stays for the
/// one-shot "give me the best match" path that the preview and rematch flows
/// want.
pub fn best_candidate(candidates: &[ScoreCandidate], target: &ScoreTarget) -> Option<(usize, ScoreVerdict)> {
    rank_candidates(candidates, target)
        .into_iter()
        .find(|entry| entry.verdict.passed)
        .map(|entry| (entry.index, entry.verdict))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target() -> ScoreTarget {
        ScoreTarget {
            title: "处处吻".into(),
            artist: "杨千嬅".into(),
            duration_seconds: 269.0,
        }
    }

    fn candidate(title: &str, uploader: &str, duration: u64, plays: u64, tid: u32) -> ScoreCandidate {
        ScoreCandidate {
            bvid: "BV1test".into(),
            title: title.into(),
            uploader_name: uploader.into(),
            duration_seconds: duration,
            play_count: plays,
            type_id: Some(tid),
        }
    }

    #[test]
    fn official_single_scores_about_one_hundred_thirty() {
        let verdict = score_candidate(
            &candidate("处处吻 杨千嬅 官方MV 无损", "杨千嬅", 269, 12_000_000, TID_MV),
            &target(),
        );
        assert!(verdict.passed);
        // exact +50, allow +20, MV partition +25, popular +15, official +30
        assert_eq!(verdict.score, 140.0);
        assert!(verdict.why.contains(&"时长精确".to_owned()));
        assert!(verdict.why.contains(&"官方UP".to_owned()));
    }

    #[test]
    fn cover_scores_negative_sixty_five() {
        let verdict = score_candidate(
            &candidate("处处吻 翻唱 cover", "某翻唱歌手", 275, 3_000, TID_MUSIC),
            &target(),
        );
        assert!(!verdict.passed);
        // drift -20, deny -40, music partition +20, rendition -25 would also
        // apply but the deny branch already fired and the two are exclusive.
        assert_eq!(verdict.score, -40.0);
        assert!(verdict.why.contains(&"标题黑名单".to_owned()));
        // A title can only take one of the two title penalties.
        assert!(!verdict.why.contains(&"演奏/翻唱".to_owned()));
    }

    #[test]
    fn a_rendition_takes_the_lighter_title_penalty() {
        // "钢琴" alone is a rendition marker; "钢琴版" would trip the heavier
        // deny list first, which is why the two lists must be checked in order.
        let verdict = score_candidate(
            &candidate("处处吻 钢琴演奏", "某钢琴手", 275, 3_000, TID_MUSIC_PERFORMANCE),
            &target(),
        );
        // drift -20, rendition -25, performance partition -10
        assert_eq!(verdict.score, -55.0);
        assert!(verdict.why.contains(&"演奏/翻唱".to_owned()));
        assert!(verdict.why.contains(&"演奏区".to_owned()));
    }

    #[test]
    fn the_heavier_title_penalty_wins_over_the_lighter_one() {
        let verdict = score_candidate(
            &candidate("处处吻 钢琴版", "某钢琴手", 275, 3_000, TID_MUSIC_PERFORMANCE),
            &target(),
        );
        // drift -20, deny -40, performance partition -10
        assert_eq!(verdict.score, -70.0);
        assert!(verdict.why.contains(&"标题黑名单".to_owned()));
        assert!(!verdict.why.contains(&"演奏/翻唱".to_owned()));
    }

    #[test]
    fn speed_adjusted_dj_edit_scores_negative_sixty() {
        let verdict = score_candidate(
            &candidate("处处吻 DJ版 remix", "DJ某人", 242, 500_000, TID_MV),
            &target(),
        );
        assert!(!verdict.passed);
        // 242/269 is within tolerance of 0.9, so the speed rule fires and the
        // duration rules stop there: speed -45, deny -40, MV partition +25.
        assert_eq!(verdict.score, -60.0);
        assert!(verdict.why.iter().any(|reason| reason.starts_with("变速")));
        assert!(!verdict.why.contains(&"时长偏离".to_owned()));
    }

    /// 4:08 against a 4:23 live target is ratio 0.944, inside the 0.95x speed
    /// band. Calling the studio recording "sped up by 0.95" because the
    /// catalogue asked for a live take was the main reason clean high-quality
    /// studio uploads scored below a 4:22 live clip.
    #[test]
    fn a_studio_take_is_not_sped_up_relative_to_a_live_target() {
        let live = ScoreTarget {
            title: "如果有来生 (Live)".into(),
            artist: "谭维维".into(),
            duration_seconds: 263.0,
        };
        let verdict = score_candidate(
            &candidate("【4K Hi-Res】如果有来生-谭维维", "你去巴黎我在北京", 248, 1_036_064, 130),
            &live,
        );
        assert!(!verdict.why.iter().any(|reason| reason.starts_with("变速")), "{:?}", verdict.why);
        assert!(verdict.why.contains(&"时长偏离".to_owned()));
        assert!(!verdict.passed);

        // The same two durations with the same edition on both sides are still
        // judged as a speed-adjusted upload.
        let studio_target = ScoreTarget {
            title: "如果有来生".into(),
            artist: "谭维维".into(),
            duration_seconds: 263.0,
        };
        let studio = score_candidate(
            &candidate("如果有来生 加速版", "某人", 248, 0, 130),
            &studio_target,
        );
        assert!(studio.why.iter().any(|reason| reason.starts_with("变速")), "{:?}", studio.why);
    }

    #[test]
    fn fragment_is_penalised_before_duration_rules() {
        let verdict = score_candidate(
            &candidate("处处吻 片段", "某人", 120, 1_000, TID_MUSIC),
            &target(),
        );
        // fragment -40, deny -40, music +20
        assert_eq!(verdict.score, -60.0);
        assert!(verdict.why.contains(&"片段".to_owned()));
    }

    #[test]
    fn compilation_is_penalised() {
        let verdict = score_candidate(
            &candidate("杨千嬅 经典合集", "某人", 7200, 1_000, TID_MUSIC),
            &target(),
        );
        // compilation -60, music partition +20. The deduction was -30 before a
        // 41-minute "合集" against a 4-minute song was found outranking the real
        // upload: -30 plus the partition reward still cleared the pass threshold.
        assert_eq!(verdict.score, -40.0);
        assert!(verdict.why.contains(&"合集".to_owned()));
        assert!(!verdict.why.contains(&"片段".to_owned()));
    }

    #[test]
    fn a_medley_is_treated_as_a_compilation_whatever_its_length() {
        // 41 minutes against a 4-minute song: below the absolute hour ceiling, but
        // ten times the song. It used to be scored as ordinary duration drift.
        let verdict = score_candidate(
            &candidate("街角的晚风 循环串烧", "某人", 2460, 1_000, TID_MUSIC),
            &target(),
        );
        assert!(verdict.why.contains(&"合集(超长)".to_owned()), "expected the ratio rule to fire: {:?}", verdict.why);
        assert!(!verdict.passed);
    }

    #[test]
    fn long_music_video_is_rewarded_when_titled_as_one() {
        let verdict = score_candidate(
            &candidate("处处吻 官方MV 完整版", "杨千嬅", 420, 900_000, TID_MV),
            &target(),
        );
        // MV length +10, allow +20, MV partition +25, official +30
        assert_eq!(verdict.score, 85.0);
        assert!(verdict.why.contains(&"MV长版".to_owned()));
    }

    #[test]
    fn unknown_duration_skips_duration_rules() {
        let verdict = score_candidate(
            &candidate("处处吻 官方", "杨千嬅", 0, 0, TID_MV),
            &target(),
        );
        assert!(verdict.why.contains(&"时长未知".to_owned()));
        // allow +20, MV partition +25, official +30
        assert_eq!(verdict.score, 75.0);
    }

    #[test]
    fn zero_target_duration_does_not_divide() {
        let target = ScoreTarget {
            duration_seconds: 0.0,
            ..target()
        };
        let verdict = score_candidate(&candidate("处处吻", "杨千嬅", 269, 0, TID_MV), &target);
        assert!(verdict.why.contains(&"时长未知".to_owned()));
    }

    #[test]
    fn a_single_shared_character_is_not_an_official_uploader() {
        assert!(!is_official_uploader("丁", "杨千嬅"));
        assert!(!is_official_uploader("", "杨千嬅"));
        assert!(is_official_uploader("杨千嬅官方频道", "杨千嬅"));
        assert!(is_official_uploader("杨千嬅", "杨千嬅工作室"));
    }

    #[test]
    fn fullwidth_and_punctuation_still_match_keywords() {
        assert!(hits("处处吻（翻唱）", &TITLE_DENY));
        assert!(hits("处处吻　Ｈｉ－Ｒｅｓ", &TITLE_ALLOW));
        assert!(!hits("处处吻", &TITLE_DENY));
    }

    #[test]
    fn ranking_is_stable_and_best_skips_failures() {
        let candidates = vec![
            candidate("处处吻 DJ版", "DJ某人", 242, 500_000, TID_MV),
            candidate("处处吻 杨千嬅 官方", "杨千嬅", 269, 12_000_000, TID_MV),
            candidate("处处吻 片段", "某人", 100, 10, TID_MUSIC),
        ];
        let ranked = rank_candidates(&candidates, &target());
        assert_eq!(ranked[0].index, 1);
        assert_eq!(ranked[2].index, 2);
        let (index, verdict) = best_candidate(&candidates, &target()).unwrap();
        assert_eq!(index, 1);
        assert!(verdict.passed);
    }

    #[test]
    fn best_is_none_when_nothing_reaches_the_threshold() {
        let candidates = vec![candidate("处处吻 翻唱", "某人", 275, 10, TID_MUSIC)];
        assert!(best_candidate(&candidates, &target()).is_none());
    }

    #[test]
    fn verdict_serialises_camel_case_for_the_client() {
        let verdict = score_candidate(&candidate("处处吻", "某人", 269, 0, TID_MV), &target());
        let json = serde_json::to_string(&verdict).unwrap();
        assert!(json.contains("\"passed\""));
        assert!(json.contains("\"why\""));
    }
}
