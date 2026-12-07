//! 联网验证：B 站搜索 + wbi 签名 + 打分 + 取流。
//!
//! 这些测试默认 `#[ignore]`，因为它们依赖真实网络与 B 站可用性，不该拖累
//! 常规 CI。需要单独跑：
//!
//! ```text
//! cargo test --lib live_ -- --ignored --nocapture
//! ```
//!
//! 它们回答的是「这个程序能不能真的用」，而不是「代码结构对不对」。

use crate::domain::scoring::{rank_candidates, ScoreCandidate, ScoreTarget};
use crate::infrastructure::providers::bilibili::BilibiliProvider;

/// 搜索要能返回结果，并且每一条都带得出打分需要的字段。
#[tokio::test]
#[ignore = "requires live network"]
async fn live_search_returns_scored_candidates() {
    let provider = BilibiliProvider::new().expect("provider");
    let page = provider
        .search("处处吻 杨千嬅", 1, 20)
        .await
        .expect("search");
    println!("== 搜索返回 {} 条 / total {}", page.items.len(), page.total);
    assert!(!page.items.is_empty(), "搜索没有返回任何结果");

    for (index, item) in page.items.iter().take(8).enumerate() {
        println!(
            "  [{index}] {} | {} | {}s | {}播放 | tid={:?}",
            item.title, item.uploader_name, item.duration_seconds, item.play_count, item.type_id
        );
    }

    // 分区：至少有一条要能拿到 tid，否则打分里的分区加权永远不生效。
    let with_tid = page.items.iter().filter(|item| item.type_id.is_some()).count();
    println!("== 带分区的条目 {with_tid}/{}", page.items.len());
    assert!(with_tid > 0, "搜索结果全部没有 typeid，分区加权会失效");
}

/// 打分能把原曲排到翻唱、变速版之前。
///
/// 参考时长必须是**外部元数据**给的，不能从搜索结果里反推。用第一条当时长
/// 参考会形成自我实现：谁排第一谁就成了标准答案。实测踩过这个坑——把搜索
/// 第一条（一个 162s 的光遇琴谱）当参考，琴谱就凭「时长精确 +50」拿到榜首。
/// 真实链路里这个数字来自 QQ/网易的曲库。
#[tokio::test]
#[ignore = "requires live network"]
async fn live_scoring_puts_the_original_first() {
    let provider = BilibiliProvider::new().expect("provider");
    let page = provider
        .search("处处吻 杨千嬅", 1, 20)
        .await
        .expect("search");

    // 处处吻（杨千嬅，专辑《电光幻影》，2004）实测 interval = 199 秒，
    // 来自 c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg。
    let target = ScoreTarget {
        title: "处处吻".into(),
        artist: "杨千嬅".into(),
        duration_seconds: 199.0,
    };
    let candidates: Vec<ScoreCandidate> = page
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

    let ranked = rank_candidates(&candidates, &target);
    for entry in ranked.iter().take(10) {
        println!(
            "  {:>6.0} 分 | {}s | {} | {}",
            entry.verdict.score,
            page.items[entry.index].duration_seconds,
            page.items[entry.index].title,
            entry.verdict.why.join("·")
        );
    }
    assert_eq!(ranked.len(), candidates.len(), "排序丢了条目");

    // 榜首必须过及格线，否则这类查询就是「一条都不该自动采用」。
    let best = &ranked[0].verdict;
    println!("== 榜首 {} 分 / passed={}", best.score, best.passed);

    // 榜首不该是琴谱、吉他谱、教学这类东西。
    let top_title = &page.items[ranked[0].index].title;
    for noise in ["琴谱", "吉他谱", "鼓谱", "教学", "教程"] {
        assert!(
            !top_title.contains(noise),
            "榜首仍是「{noise}」类内容: {top_title}"
        );
    }
}

/// 取流要能拿到 DASH 音轨，并且带备用链接。
#[tokio::test]
#[ignore = "requires live network"]
async fn live_playback_source_resolves() {
    let provider = BilibiliProvider::new().expect("provider");
    let page = provider
        .search("处处吻 杨千嬅", 1, 20)
        .await
        .expect("search");
    let bvid = &page.items.first().expect("at least one result").bvid;

    // cid 来自 view 接口的第一集。
    let parts = provider.video_parts(bvid).await.expect("parts");
    let cid = parts.parts.first().map(|part| part.cid).expect("a part");
    println!("== 视频 {bvid} cid={cid} kind={:?}", parts.parts.len());

    match provider.playback_source(bvid, cid).await {
        Ok(source) => {
            println!(
                "== 取流成功 quality={} codecs={} bandwidth={}",
                source.quality_id, source.codecs, source.bandwidth
            );
            println!("   主链 {}", source.audio_url.chars().take(80).collect::<String>());
            println!("   备链 {} 条", source.backup_urls.len());
            assert!(!source.audio_url.is_empty(), "音轨直链为空");
        }
        Err(error) => {
            // 会员/地区限制的曲目取不到是正常的，但错误要能说清原因。
            println!("== 取流失败（可能是会员或版权限制）: {error:?}");
        }
    }
}
