// 验证 B 站搜索链路：wbi 签名 + 搜索 + 打分排序
//
// 这是「程序能不能用」的唯一判据。GUI 起来了不代表能用，
// 能用 = 能搜到歌、能取到流、打分能挑出原曲。

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let bili = bilimusic_lib::infrastructure::providers::bilibili::BilibiliProvider::new()?;

    let keyword = std::env::args().nth(1).unwrap_or_else(|| "处处吻 杨千嬅".to_string());
    println!("== 搜索: {keyword}");

    let page = bili.search(&keyword, 1, 20).await?;
    println!("   返回 {} 条 / total {}", page.items.len(), page.total);

    for (i, item) in page.items.iter().take(6).enumerate() {
        println!(
            "   [{}] {} | {} | {}s | {}播放 | tid={:?}",
            i, item.title, item.uploader_name, item.duration_seconds, item.play_count, item.type_id
        );
    }

    if page.items.is_empty() {
        println!("!! 没有结果，搜索链路有问题");
        return Ok(());
    }

    // 打分：目标时长取第一条的时长当作假设值（真实场景来自 QQ/网易元数据）
    let reference = page.items[0].duration_seconds as f64;
    let target = bilimusic_lib::domain::scoring::ScoreTarget {
        title: keyword.clone(),
        artist: "杨千嬅".into(),
        duration_seconds: reference,
    };
    println!("\n== 打分（参考时长 {reference}s，只是拿第一条当假设）");
    let candidates: Vec<_> = page
        .items
        .iter()
        .map(|i| bilimusic_lib::domain::scoring::ScoreCandidate {
            bvid: i.bvid.clone(),
            title: i.title.clone(),
            uploader_name: i.uploader_name.clone(),
            duration_seconds: i.duration_seconds,
            play_count: i.play_count,
            type_id: i.type_id,
        })
        .collect();
    let ranked = bilimusic_lib::domain::scoring::rank_candidates(&candidates, &target);
    for entry in ranked.iter().take(6) {
        let item = &page.items[entry.index];
        println!(
            "   {:>6.0} 分 {} | {}",
            entry.verdict.score, item.title, entry.verdict.why.join("·")
        );
    }

    // 取流：拿最高分那条试
    let best = &page.items[ranked[0].index];
    println!("\n== 取流: {}", best.bvid);
    match bili.audio_source(&best.bvid, 0).await {
        Ok(source) => {
            println!("   音质 id={} codecs={} bandwidth={}", source.quality_id, source.codecs, source.bandwidth);
            println!("   主链 {}", &source.audio_url.chars().take(90).collect::<String>());
            println!("   备链 {} 条", source.backup_urls.len());
        }
        Err(e) => println!("   取流失败: {e:?}"),
    }

    Ok(())
}
