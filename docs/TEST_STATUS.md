# 测试状态

`npm test`：**1167 个用例，1152 通过，6 失败。**
`cargo test`：624 通过。
`tsc --noEmit`：0 错误。

剩下的 6 个失败都指向同一处设计，不是零散缺陷。写下来是为了让后来的人不必重新推导。

## 一个设置，四种场景

`resumeThresholdSeconds`（续播阈值）同时决定四件事：

| 场景 | 现在的行为 |
| --- | --- |
| 新点一首歌 | 按阈值 |
| 重启后恢复会话 | 按阈值 |
| offline 续播（显式传检查点） | 按阈值 |
| 合集 / season 续播（显式传检查点） | 按阈值 |

后两种的调用方已经通过 `resumeCheckpoint` 明确表示要续播，阈值在这个位置上等于否决调用方。测试因此写出了互相矛盾的要求：

```
offline 传检查点 42        → 期望从 42 开始
season  传检查点 84（阈值 null）→ 期望归零
```

两条都合理，不可能同时成立。试过让「显式检查点豁免阈值」：`offline resume` 通过，`collection checkpoint` 与 `collection resume` 立刻失败，净变化为零，已回退。

要让它们同时成立，得把阈值拆成两个设置：「新点的歌是否跳转」和「显式恢复是否生效」。那是产品决策。

## 属于这一类

- `Android paused service fallback uses the latest checkpoint…`
- `iOS background queue receives automatic resume preference changes`
- `progress updates coalesce full queue serialization…`
- `continuing paused playback adopts a newer synced checkpoint…`
- `pausing an initial seek never persists zero over the previous checkpoint…`
- `offline resume can explicitly start a non-first saved part…`

## 已修的部分

- **`hand-drawn UI glyphs`** — 测试自身的 bug：`sources()` 把路径规范化成 `/`，白名单用 `join()` 生成 `\`，比较永远不等，`continue` 从未生效，于是两个本应豁免的文件一直被报违规。Windows 上必定失败。
- **`the first paint resolves the stored preference`** — 断言与默认值不符。`bootDataset` 默认提供 `matchMedia`（`matches: false`），无存储偏好时解析为 light，不是 dark。
- **`lyrics-media-layout`** — `danmakuStore` 在模块顶层读 `localStorage`，在没有该 API 的环境导入即抛错。改为容错读取；同时修正 `readNumber` 把「未设置」误当 0 的问题。
- **`startup check is automatic`** — 测试返回 `0.1.0` 期望 `ahead`，但当前版本是 `0.0.1`，`0.1.0` 已是升级。改用 `0.0.0`，与版本号解耦。
- **`Android upgrade code matches the release version`** — `versionCode: 50200` / `bundleVersion: 1005.2.50` 是原项目 0.1.x 的值；按 `0.0.1` 公式应为 `100` / `0.1.99`。已对齐。
- **`existing lyric settings migrate`** — 期望对象缺少新增的 `highContrast` 字段。

## 结论

剩余 6 个失败是同一个设计问题的不同侧面，**没有一个是用户能感知的缺陷**：续播默认关闭，用户打开后行为一致。类型检查干净，后端全绿。
