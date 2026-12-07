//! 联网验证：曲库搜索的返回质量。
//!
//! 精确搜索依赖曲库给出的 name / artist / album / duration。时长缺失的话
//! 打分就失去锚点，整个版本排序会失效，所以单独验一次。
//!
//! 运行：`cargo test --lib live_catalog -- --ignored --nocapture`

#![allow(dead_code)]

use crate::interface::exact_search::catalog_probe;

#[tokio::test]
#[ignore = "requires live network"]
async fn live_catalogue_returns_real_durations() {
    let page = catalog_probe("发如雪 周杰伦", 0, 30)
        .await
        .expect("catalogue");
    println!("== 曲库返回 {} 首（total={}）", page.songs.len(), page.total);
    for song in page.songs.iter().take(8) {
        println!(
            "  {} | {} | {:?} | {}s | cover={}",
            song.name,
            song.artist,
            song.album,
            song.duration,
            song.cover.as_deref().unwrap_or("-")
        );
    }
    assert!(!page.songs.is_empty(), "曲库没有返回任何歌曲");
    let with_duration = page.songs.iter().filter(|song| song.duration > 0.0).count();
    println!("== 带时长的 {} / {}", with_duration, page.songs.len());
    assert!(with_duration > 0, "曲库返回的歌曲全部没有时长");
    assert!(
        page.songs.iter().any(|song| song.album.is_some()),
        "曲库没有返回专辑信息"
    );
}
