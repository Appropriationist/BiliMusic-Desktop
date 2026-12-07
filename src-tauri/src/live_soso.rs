//! 联网验证：曲库搜索的抗抖动能力。
//!
//! QQ 音乐的 soso 接口大约 40% 概率返回 500。程序里加了重试，这个测试确认
//! 重试之后连续多次查询都能拿到结果——因为「偶尔搜不出歌」是最难被用户理解
//! 的故障。
//!
//! 运行：`cargo test --lib live_soso -- --ignored --nocapture`

#![allow(dead_code)]

use crate::interface::exact_search::catalog_probe;

#[tokio::test]
#[ignore = "requires live network"]
async fn live_soso_survives_transient_500s() {
    let mut failures = Vec::new();
    for attempt in 0..8 {
        match catalog_probe("周杰伦", attempt * 30, 30).await {
            Ok(page) => println!(
                "第 {} 次：{} 首（total={}）",
                attempt + 1,
                page.songs.len(),
                page.total
            ),
            Err(reason) => {
                println!("第 {} 次失败：{}", attempt + 1, reason);
                failures.push(reason);
            }
        }
    }
    println!("== 失败 {} / 8", failures.len());
    // 重试应当把这 40% 的抖动压到几乎为零。
    assert!(
        failures.len() <= 1,
        "重试后仍有 {} 次失败：{:?}",
        failures.len(),
        failures
    );
}
