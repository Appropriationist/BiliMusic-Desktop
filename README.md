# Vidless

**Listen to the video. No picture.**

Vidless = vid (video) + -less (without): a cross-platform music player that uses Bilibili videos as its audio source and searches songs through the QQ Music catalog. Available for Windows, Android phones/tablets, and Android TV / car screens.

**听视频，只听声音。** Vidless = vid（视频）+ -less（去掉）：用 B 站上传的音乐作为音源，用 QQ 音乐曲库来搜歌的跨平台音乐播放器。

支持 **Windows 桌面**、**Android 手机 / 平板** 和 **Android 大屏 / 车机**。歌单、收藏、听歌记录和部分偏好可以在设备之间同步。

![Vidless 桌面端首页：正在播放晴天，带封面、最近播放列表和完整播放栏](docs/screenshots/desktop-home.png)

## 它解决什么问题

B 站有大量音乐投稿，却没有「歌曲」这一层：同一首歌可能被不同 UP 主上传了十几个版本，标题和时长各不相同。QQ 音乐有完整的曲库信息（歌名、歌手、专辑、时长），但不提供可直接播放的音频。

Vidless 把两边接起来：

1. **按歌搜**：输入歌名、歌手或专辑，从 QQ 音乐曲库找到原曲。
2. **自动找音源**：把歌曲交给匹配器，在 B 站上传中找出时长、版本、音质更合适的视频。
3. **按音乐播放**：隐藏视频画面，只播放音频，并接入系统媒体控制、队列、歌词、下载与歌单。
4. **换一个版本**：原始音源失效或版本不合适时，从版本列表里换一个，播放器会立即用新音源继续当前队列。

## 截图

桌面端（1600×1060，浅色主题）：

| 搜索与版本 | 歌词页 |
| --- | --- |
| ![在 Vidless 桌面端搜索周杰伦](docs/screenshots/desktop-search.png) | ![Vidless 歌词页：晴天封面与逐行歌词](docs/screenshots/desktop-lyrics.png) |

| 歌曲版本列表 | 播放中的版本与播放栏 |
| --- | --- |
| ![同一首歌的 B 站上传版本列表，标注匹配评分](docs/screenshots/desktop-versions.png) | ![Vidless 播放中的版本列表与底部播放栏](docs/screenshots/desktop-playing.png) |

Android 大屏 / 车机（1280×720，横屏触控与遥控器布局）：

| 首页 | 音乐库与合集 |
| --- | --- |
| ![Vidless 大屏版首页，左侧导航、顶部歌单入口与底部播放栏](assets/screenshots/large-screen-home.png) | ![Vidless 大屏版音乐库，显示合集标题与分 P 列表](assets/screenshots/large-screen-detail.png) |

> 截图来自实际安装的 Vidless 0.1.1 桌面程序；大屏截图取自 Android 模拟器上的 0.1.0 版本。示例歌曲为公开可搜索的 B 站投稿。

## 功能

- **按歌曲搜索**：支持歌名、歌手、专辑关键词；曲库搜索显示歌曲、歌手、专辑和时长，30 首一页。
- **多版本匹配与评分**：点开歌曲可以看到它在 B 站的全部上传，默认按匹配度排序，并显示时长、UP 主、匹配分；按原唱、现场、教学、伴奏等版本类型筛选。评分综合考虑标题、歌手、时长、合集、投稿类型等因素，完整规则见 [`docs/SOURCE_TITLES.md`](docs/SOURCE_TITLES.md)。
- **歌词**：优先读取已选歌词，否则自动匹配并回退到候选；支持逐行歌词、双语歌词、歌词偏移、手动搜索与替换；带视频时可以打开同曲 MV 或视频小窗播放。
- **播放与音质**：支持在线流式播放、自动选择音质、快速起播和预缓存下一首；支持顺序、循环、随机播放；提供倍速、定时停止、断点续播和听歌统计。
- **歌单与收藏**：本地歌单、导入歌单、喜欢歌曲、收藏夹、关注 UP 主；歌单「更多」菜单支持打乱顺序，并尽量分散同一歌手的歌曲。
- **下载与离线**：批量下载、暂停、继续、取消，多选管理；Android 上默认导出到系统下载目录，应用内也保留离线副本。
- **跨设备同步**：登录 B 站账号后可选择云同步服务商，同步歌单、收藏、最近播放、记录和部分设置；同步前会先展示合并预览，冲突可手动选择。
- **插件**：主题、交互页面、探索卡片、榜单、歌词源等可作为独立的 `.bmplugin` 包安装、更新和停用；插件需授权后才能联网、读写文件和访问账号。
- **桌面体验**：系统托盘、迷你播放器、桌面歌词、全局媒体键、主题（深色 / 浅色 / 跟随系统）、强调色、窗口状态记忆。
- **Android**：原生前台播放服务、锁屏 / 耳机 / 通知控制、系统返回手势；手机版采用底部导航，大屏 / 车机版采用左侧导航，支持遥控器方向键和触控。

更多说明见：

- [Android 手机版](docs/ANDROID.md)
- [Android 大屏 / 车机版](docs/LARGE_SCREEN.md)
- [插件平台](docs/PLUGINS.md)
- [云同步](docs/CLOUD_SYNC_USAGE.md)
- [更新机制](docs/APPLICATION_UPDATES.md)

## 下载

当前版本 **0.1.1**，发布页：
[github.com/Appropriationist/Vidless/releases/tag/v0.1.1](https://github.com/Appropriationist/Vidless/releases/tag/v0.1.1)

### Windows x64

Windows 只有两种官方下载：**安装版（EXE）** 和 **免安装压缩包（ZIP）**。安装版适合一直使用、希望通过安装器升级的人；ZIP 和普通绿色软件一样，解压后双击文件夹里的 EXE 就能用，不写安装目录、不创建卸载项，适合放到固定文件夹随身带。Windows 11 与较新的 Windows 10 已自带程序运行所需的 WebView2 运行时，便携版不再随附安装器。旧的 MSI 和单独的便携 EXE 已停止提供，不再作为官方下载项。应用程序本身就是一个 EXE：界面、播放与全部功能都打包在这个可执行文件里；文件夹里的 README 和 LICENSE 只是说明与许可，不存在需要一起启动的外部模块。升级时替换新版 ZIP 即可，个人数据在系统用户数据目录中，不受替换程序影响。

Windows 安装包未进行商业代码签名。下载后如遇 SmartScreen 或「Internet 安全设置阻止了一个或多个文件」提示，属于未签名程序的常见提示；可右键文件 →「属性」→ 勾选「解除锁定」→「确定」。安装器和程序运行需要系统 `%TEMP%` 目录可写；`%TEMP%` 被拦截或磁盘已满时，NSIS 安装器会提示无法写入临时文件，此时可改用免安装 ZIP（解压到普通文件夹后运行）。

| 文件 | 说明 |
| --- | --- |
| [`Vidless_0.1.1_x64-setup.exe`](https://github.com/Appropriationist/Vidless/releases/download/v0.1.1/Vidless_0.1.1_x64-setup.exe) | **安装版（推荐初次使用）**；双击按向导安装到当前 Windows 用户，不需要管理员权限，之后从开始菜单启动 |
| [`Vidless_0.1.1_portable_windows_x64.zip`](https://github.com/Appropriationist/Vidless/releases/download/v0.1.1/Vidless_0.1.1_portable_windows_x64.zip) | **免安装版（绿色版）**；用 Windows 自带的解压或 7-Zip / WinRAR 解压到普通文件夹，再双击其中的 `Vidless_0.1.1_portable_windows_x64/Vidless_0.1.1_portable.exe`；不要直接在压缩包里双击 |

### Android 手机 / 平板（ARM64）

[`Vidless_0.1.1_Android_arm64-selfsigned.apk`](https://github.com/Appropriationist/Vidless/releases/download/v0.1.1/Vidless_0.1.1_Android_arm64-selfsigned.apk)

- Android 8.0（API 26）及以上；需要 Android System WebView 91+。
- 包名：`app.bilimusic.mobile`。
- 启动器名称：**Vidless 手机版**；首页只保留「最近播放」，音乐库为「歌单 / 收藏 / 关注」，红心歌曲位于歌单里的「我喜欢」。
- 首次安装需允许「安装未知来源应用」。

### Android 大屏 / 车机（ARM64 + ARMv7）

[`Vidless_0.1.1_Android_LargeScreen_universal-selfsigned.apk`](https://github.com/Appropriationist/Vidless/releases/download/v0.1.1/Vidless_0.1.1_Android_LargeScreen_universal-selfsigned.apk)

- 同一个 APK 同时支持 ARM64 与 ARMv7，适配普通 Android 车机、TV 和大屏。
- 包名：`app.bilimusic.large`，可与手机版同时安装。
- 启动器名称：**Vidless 车机版**；界面固定横屏，锁屏、车机与 TV 桌面各有独立图标名称，避免和手机版混淆。
- 需要 Android 8.0 及以上；界面按 Chromium 66 的 WebView 能力做兼容，建议 WebView 91+。
- **两个包的区别**：`arm64-selfsigned.apk` 是手机专用版，只有 ARM64、跟随设备横竖屏；`universal-selfsigned.apk` 是车机 / 大屏专用版，包含 ARM64 与 ARMv7，启动后锁定横屏并面向遥控器方向键设计。两个包包名不同（`app.bilimusic.mobile` / `app.bilimusic.large`），可同时安装；手机用手机版，车机用大屏版。发布目录只保留这两个已签名 APK，未签名的 `aligned.apk` / `*-unsigned.apk` 与 `.idsig` 是构建中间产物，不用于安装。

> 安装包未使用商业代码签名：Windows 首次运行可能出现 SmartScreen 提示；Android 包使用开发签名证书。完整发布说明见 [`docs/releases/0.1.1.md`](docs/releases/0.1.1.md)。Windows 安装器启动时要求 `%TEMP%` 可写；临时目录被拦截或磁盘已满时，请直接用免安装 ZIP，不必改动系统设置。

## 0.1.1 更新摘要

- **Windows 只保留两种下载**：安装版 `Vidless_0.1.1_x64-setup.exe` 与免安装 `Vidless_0.1.1_portable_windows_x64.zip`；免安装版解压后双击文件夹里唯一的 EXE 即可用，已停止提供 MSI 和单独的便携 EXE。
- Windows build 5（`0.1.1.5`）同时把上一轮末尾的下载页短屏布局修复带入桌面端。
- 点未点亮的红心会先弹出统一的「喜欢这首歌」去向选择：仅喜欢、加入已有歌单或新建歌单并加入；PC、手机 / 平板、车机同一流程，已点亮的红心一键取消喜欢。
- 手机下载空态图标不再能被长按拖起，空态图标、标题和说明在短屏手机上也完整居中可见；歌单侧栏的「整理歌单」「整理收藏」文字不再压住加号按钮，竖屏触摸目标更适合手指操作。
- 车机搜索进入时默认选中「歌曲」而非视频；提交普通关键词保持当前搜索类型，清空回到歌曲，只有粘贴视频 / BV 链接才切到视频。
- 首页只保留最近播放；音乐库改为「歌单 / 收藏 / 关注」，红心歌曲归入歌单里的「我喜欢」。
- 搜索结果可从行内更多菜单移出本次搜索并恢复；下载列表的更多菜单可打开删除文件 / 删除记录；整理歌单后显示「已保存新顺序」。
- 桌面窄窗口下从 Dock 的更多菜单进入「更换视频」；Android 两版分别显示为「Vidless 手机版」「Vidless 车机版」，覆盖安装沿用原包名与签名。
- 播放地址失效（B 站 `-404` / `62002`）时自动跳过到下一首，不再卡在错误上。
- 更换视频源后，队列和当前曲目立即刷新；播放中从头衔接，暂停时保留暂停状态。
- 手机底部导航由固定四列改为按入口数自适应，五个入口不再换行遮挡。
- 搜索页增加返回按钮，版本页改为独立的移动端页面；Android 返回手势先关闭版本页，再回到来源页。

完整说明：[`docs/releases/0.1.1.md`](docs/releases/0.1.1.md)。

## 与上游的区别

本项目基于 [licpp/BiliMusic-Desktop](https://github.com/licpp/BiliMusic-Desktop)（MIT）改写：

| | 上游 BiliMusic-Desktop | Vidless |
| --- | --- | --- |
| 搜索对象 | B 站视频 | 曲库歌曲，再匹配 B 站上传 |
| 数据单位 | 视频 / 分 P | 歌曲及其多个上传版本 |
| 版本排序 | 无 | 多因子匹配评分 |
| 应用名称与标识 | BiliMusic | Vidless（`app.vidless.desktop`） |
| 更新渠道 | 官网 / 自有服务器 | 本仓库 `updates/manifest.json` 与 GitHub Releases |

新增的曲库搜索、版本归组、评分、歌单导入、下载管理与手机版 / 大屏版代码都位于本仓库；界面中没有上游的反馈表单和官网同步入口。上游的插件系统、播放内核与云同步协议继续复用。

## 已知限制

- 曲库搜索依赖 QQ 音乐公开接口，接口限流或变化时结果会受影响；B 站关键词搜索不受此限制。
- 曲库结果不含 BV 号，播放前需要匹配一次 B 站上传；因此队列以已解析的歌曲为主。
- 歌词自动匹配可能选到 Live 版本，可在歌词页手动更换。
- 自动更新依赖本仓库 `main` 分支的清单，只提供 Windows 安装包和 Android APK 的下载信息；macOS、Linux 需要自行从源码构建。
- 手机版和大屏版都没有经过商业签名，正式分发前需要替换签名证书。

## 从源码构建

环境要求：

- Node.js 22+
- Rust stable 与 Tauri 2 对应的系统依赖
- Android 构建还需要 JDK 17、Android SDK 36/37.0、Build Tools 36.0.0、NDK 27.2.12479018

```bash
npm ci
npm run dev                  # 浏览器界面预览
npm run tauri dev            # 桌面应用
npm run build                # 前端类型检查与构建
npm run test                 # 前端测试
npm run test:rust            # Rust 测试
npm run tauri build          # 桌面安装包
```

Android：

```bash
npm run android:local -- doctor
npm run android:local -- build
npm run android:large-screen
```

Android 构建脚本与产物路径见 [`docs/ANDROID.md`](docs/ANDROID.md)。

## 项目结构

```text
src/                 React 前端（桌面、手机、大屏三套入口）
src-tauri/           Rust 后端（B 站、QQ 音乐、播放、数据库、同步）
src-tauri/gen/       构建时生成的 Android 工程
native/              原生播放器与平台桥接（Android / iOS / 鸿蒙）
plugins/             内置插件集合
docs/               功能与发布文档
docs/changes/        逐项变更记录
updates/manifest.json 应用内更新清单
assets/              图标、截图与主题素材
website/             官网页面与发布数据
```

## 许可证

MIT。上游版权归 licpp 所有；详见 [LICENSE](LICENSE) 与 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
