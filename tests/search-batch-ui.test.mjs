import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

// The search result lists render their multi-select controls from these
// screens, and the catalogue has no stable Bilibili id to act on before a
// version is resolved. Guard both entry points and the click-to-select wiring.
test('search results toggle selection from the whole song row and expose visible batch actions', () => {
  const catalog = readFileSync('src/features/search/SongList.tsx', 'utf8')
  assert.match(catalog, /onClick=\{selecting \? onToggle : onOpen\}/)
  assert.match(catalog, /aria-pressed=\{selecting \? selected : undefined\}/)
  assert.match(catalog, /song-list-selection/)
  assert.match(catalog, /下载所选/)
  assert.match(catalog, /加入歌单/)
  assert.match(catalog, /下一首播放/)
  assert.match(catalog, /点击歌曲即可选择，再点一次取消/)
  assert.match(catalog, /取消选择/)
})

test('video search has a batch toolbar and selection changes the row action', () => {
  const results = readFileSync('src/features/search/SearchView.tsx', 'utf8')
  assert.match(results, /onClick=\{\(\) => \(selecting \? toggleResult\(item\.bvid\) : void resultAction\(item, 'play'\)\)\}/)
  assert.match(results, /\{selecting && <p className="batch-selection-hint">/)
  assert.match(results, /search-batch/)
  assert.match(results, /role="toolbar" aria-label="已选视频操作"/)
  assert.match(results, /所选视频没有可播放的分 P/)
})

test('home and music library use distinct visible tab sets', () => {
  const library = readFileSync('src/features/library/LibraryView.tsx', 'utf8')
  assert.match(library, /id: 'recent', label: '最近播放'/)
  const home = library.match(/const homeTabs:[^=]+=\s*\[([\s\S]*?)\]/)?.[1] ?? ''
  const music = library.match(/const musicTabs:[^=]+=\s*\[([\s\S]*?)\]/)?.[1] ?? ''
  assert.equal((home.match(/id: '/g) ?? []).length, 1)
  assert.match(home, /id: 'recent', label: '最近播放'/)
  assert.deepEqual([...music.matchAll(/id: '([^']+)', label: '([^']+)'/g)].map(match => [match[1], match[2]]), [['playlists', '歌单'], ['collections', '收藏'], ['creators', '关注']])
  assert.doesNotMatch(music, /saved|已收藏/)
  assert.match(library, /id: 'collections', label: '收藏'/)
  assert.match(library, /id: 'creators', label: '关注'/)
  assert.match(library, /scrollable/)
  assert.match(library, /const homeTabs/)
  assert.match(library, /const musicTabs/)
})

test('search rows offer a reachable remove action that only hides that result', () => {
  const catalog = readFileSync('src/features/search/SongList.tsx', 'utf8')
  assert.match(catalog, /className="song-list-more"/)
  assert.match(catalog, /从搜索结果移除/)
  assert.match(catalog, /显示已移除的歌曲/)
  assert.match(catalog, /ignoredCatalogRows\.add\(song\.id\)/)
  assert.match(catalog, /ignoredCatalogRows\.clear\(\)/)
  assert.match(catalog, /visible\.map\(song =>/)
})

test('the organizer shows completion feedback and narrow docks keep replace video in a menu', () => {
  const organizer = readFileSync('src/shared/useOrganizer.tsx', 'utf8')
  const layout = readFileSync('src/styles/components/layout.css', 'utf8')
  const app = readFileSync('src/app/App.tsx', 'utf8')
  assert.match(organizer, /已保存新顺序/)
  assert.match(layout, /dock-tools-more\.action-menu-trigger \{ display:grid; \}/)
  assert.match(app, /triggerClassName="dock-tools-more"/)
})

test('mobile dock leaves the playback mode wrapper hidden and labels the queue control', () => {
  const css = readFileSync('src/styles/mobile.css', 'utf8')
  const app = readFileSync('src/app/App.tsx', 'utf8')
  assert.match(css, /\.dock-controls > \.playback-mode-menu \{ display:none!important; \}/)
  assert.match(css, /\.dock-control-label \{ display:block;font-size:var\(--text-10\)/)
  assert.match(app, /dock-control-label[^>]*>队列/)
})

test('car search adds catalogue songs while its settings no longer open a plugin market', () => {
  const search = readFileSync('src/large-screen/Library.tsx', 'utf8')
  const settings = readFileSync('src/large-screen/Settings.tsx', 'utf8')
  const app = readFileSync('src/large-screen/LargeScreenApp.tsx', 'utf8')
  assert.match(search, /type LargeSearchKind = 'song' \| 'video' \| 'creator'/)
  assert.match(search, /searchBilibiliSongs/)
  assert.match(search, /B 站还没有这首歌的上传/)
  assert.doesNotMatch(settings, /ExtensionSettingsEntry/)
  assert.match(settings, /PluginSettingsEntry/)
  assert.match(app, /onOpenPluginSettings=\{\(\) => navigate\(\{\s*kind: 'plugin-settings'\s*\}\)\}/)
})
