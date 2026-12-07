//! 分区分布的实测探针。
//!
//! 上游打分只认 193（MV）和 3（音乐），其余一律 -10。但真实搜索里音乐内容
//! 散在很多分区，这条规则会把真原曲按成负分。这个探针把实际 tid 打出来，
//! 用于确定该放行哪些分区。

use crate::infrastructure::providers::bilibili::BilibiliProvider;
use std::collections::BTreeMap;

#[tokio::test]
#[ignore = "requires live network"]
async fn live_partition_distribution() {
    let provider = BilibiliProvider::new().expect("provider");
    for keyword in ["处处吻 杨千嬅", "起风了 吴青峰", "晴天 周杰伦"] {
        let page = provider.search(keyword, 1, 20).await.expect("search");
        let mut histogram: BTreeMap<u32, Vec<&str>> = BTreeMap::new();
        for item in &page.items {
            if let Some(tid) = item.type_id {
                histogram.entry(tid).or_default().push(&item.title);
            }
        }
        println!("\n===== {keyword} —— {} 条", page.items.len());
        for (tid, titles) in &histogram {
            println!("  tid={tid:<4} {} 条", titles.len());
            for title in titles.iter().take(2) {
                println!("        {}", &title.chars().take(46).collect::<String>());
            }
        }
    }
}
