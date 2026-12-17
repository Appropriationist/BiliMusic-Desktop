import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {build} from 'esbuild'

const source = path => readFileSync(path, 'utf8')

test('every generated SVG icon opts out of native image dragging, and the empty download illustration is decorative', () => {
  const icons = source('src/shared/icons.tsx')
  // Both render paths (themed vector + Lucide fallback) receive draggable=false.
  assert.match(icons, /const noDrag = \{draggable: false\}/)
  assert.match(icons, /<Fallback ref=\{ref\} \{\.\.\.noDrag\} \{\.\.\.props\} \/>/)
  assert.match(icons, /<VectorIcon \{\.\.\.props\} ref=\{ref\}/)
  assert.match(icons, /\{\.\.\.noDrag\}\s*\n\s*width=\{size\}/)
  const downloads = source('src/features/downloads/DownloadsView.tsx')
  assert.match(downloads, /<span className="download-empty-art" aria-hidden="true">/)
  assert.match(downloads, /<div className="download-empty">\s*\{?\/?\*?[\s\S]{0,180}<span className="download-empty-art"/)
  const css = source('src/styles/theme.css')
  assert.match(css, /svg,\[data-download-empty-icon\] \{ -webkit-user-drag: none; user-drag: none; pointer-events: none; \}/)
  assert.match(source('src/styles/global.css'), /\.download-empty-art\{[^}]*-webkit-user-select:none;user-select:none;cursor:default/)
  assert.match(source('src/styles/global.css'), /\.download-empty-art>svg\{[^}]*pointer-events:none;-webkit-user-drag:none/)
  // Inside DownloadsPage the remaining scroll pane can be only ~144px tall on
  // a 360x640 phone; a full-page 18vh top padding pushed the icon and heading
  // under the fold. Center the shared empty-state within that pane instead.
  const pageCss = source('src/features/downloads/downloads-page.css')
  assert.match(pageCss, /\.downloads-page > \.downloads-view \{[^}]*display: flex;[^}]*flex-direction: column;[^}]*padding: 8px 3px 0;/)
  assert.match(pageCss, /\.downloads-page > \.downloads-view > \.download-empty \{[^}]*flex: 1 1 auto;[^}]*justify-content: center;[^}]*min-height: 0;[^}]*padding: 16px 20px;/)
  assert.match(pageCss, /@media \(max-height: 760px\)[\s\S]*\.download-empty \.download-empty-art \{ width: 44px; height: 44px;/)
})

test('a like always opens the shared destination dialog; an unlike stays one click', async () => {
  // favoriteIntent only depends on zustand. Bundle that real store into an ESM
  // data-url module (no CSS, no DOM): this exercises the actual state machine
  // rather than a reimplementation.
  const code = (await build({stdin: {contents: "export * from './src/features/library/favoriteIntent.ts'", resolveDir: process.cwd()}, bundle: true, write: false, format: 'esm'})).outputFiles[0].text
  const {useFavoriteIntent, beginFavorite, confirmLiked, clearFavoritePending, isFavoriteLiked} = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
  useFavoriteIntent.setState({liked: {}, pending: null, pendingKeys: {}})
  const track = {id: 't1', title: '歌', liked: false, source: {provider: 'bilibili', bvid: 'BV1', cid: 1}}
  // First press: dialog owns the write; nothing is marked liked yet.
  assert.equal(beginFavorite(track), false)
  assert.equal(useFavoriteIntent.getState().pending?.track.id, 't1')
  assert.equal(isFavoriteLiked(track), false)
  // A second press while the dialog is open is swallowed, never toggles silently.
  assert.equal(beginFavorite(track), true)
  assert.equal(isFavoriteLiked(track), false)
  // Confirm → the session flag reflects the real database answer.
  confirmLiked('t1', true)
  clearFavoritePending()
  assert.equal(isFavoriteLiked(track), true)
  assert.equal(useFavoriteIntent.getState().pending, null)
  // A lit heart returns true so the surface runs its one-click un-like.
  assert.equal(beginFavorite({...track, liked: true}), true)
  assert.equal(useFavoriteIntent.getState().pending, null)

  const dialog = source('src/features/library/FavoriteDestinationDialog.tsx')
  assert.match(dialog, /仅喜欢/)
  assert.match(dialog, /新建歌单并加入/)
  assert.match(dialog, /加入已有歌单/)
  assert.match(dialog, /createPlaylist\(/)
  assert.match(dialog, /addTracksToPlaylist\(id, \[saved\.id\]\)/)
  assert.match(dialog, /toggleStoredFavorite\(saved\.id\)/)
  assert.match(dialog, /changeLinkedVideo\(target\.biliFolderId, saved\.source\.bvid, true\)/)
  assert.match(dialog, /setNotice\('这是多 P 视频，请回到列表点开对应分 P 后再加入歌单。'\)/)
  assert.match(dialog, /onDone: \(liked: boolean\) => void/)
  // Cancel is explicit and does not call any write API.
  assert.match(dialog, /const close = \(\) => \{\s*if \(!pending\) onCancel\(\)\s*\}/)
})

test('all heart entry points route unliked clicks through the shared favorite dialog', () => {
  const app = source('src/app/App.tsx')
  const lib = source('src/features/library/LibraryView.tsx')
  const search = source('src/features/search/SearchView.tsx')
  const host = source('src/features/library/TrackActions.tsx')
  const large = source('src/large-screen/LargeScreenApp.tsx')
  assert.match(app, /beginFavorite\(\{\.\.\.latest, liked: false\}, 'dock-favorite'\)/)
  assert.match(app, /const favoriteLiked = favoriteSession \?\? current\?\.liked \?\? false/)
  assert.match(lib, /beginFavorite\(\{\.\.\.track, liked: false\}, `library:\$\{track\.id\}`\)/)
  assert.match(lib, /const favoriteStateFor = \(track: Track\) => favoriteSession\[track\.id\] \?\? favoriteOverrides\[track\.id\] \?\? track\.liked/)
  assert.match(search, /beginFavorite\(\{\.\.\.track, liked: false\}, key\)/)
  assert.match(search, /confirmLiked\(stored\.id, liked\)/)
  assert.match(host, /useFavoriteIntent\(state => state\.pending\)/)
  assert.match(host, /<FavoriteDestinationDialog key=\{favorite\.track\.id\} track=\{favorite\.track\} onDone=\{finishFavorite\} onCancel=\{cancelFavorite\} \/>/)
  assert.match(large, /setFavoriteTarget\(row\)/)
  assert.match(large, /<FavoriteDestinationDialog\s+key=\{favoriteTarget\.id\}/)
  assert.doesNotMatch(host, /toggleStoredFavorite/)
})

test('car search defaults to songs, keeps the active tab across submit, and only video links or explicit tab switching ask for video', () => {
  const app = source('src/large-screen/LargeScreenApp.tsx')
  const lib = source('src/large-screen/Library.tsx')
  assert.match(app, /\[searchKind, setSearchKind\] = useState<LargeSearchKind>\('song'\)/)
  assert.doesNotMatch(app, /setSearchKind\('video'\)/)
  assert.match(lib, /const searchTab = useRef<HTMLButtonElement>\(null\)/)
  assert.match(lib, /searchTab\.current\?\.focus\(\{preventScroll: true\}\)/)
  assert.equal((lib.match(/setKind\('video'\)/g) ?? []).length, 2)
  assert.match(lib, /const clear = \(\) => \{\s*setInput\(''\)\s*setQuery\(''\)\s*setKind\('song'\)/)
  assert.match(lib, /onClick=\{query \? clear : onBack\}/)
})

test('phone action rails keep labels on one line with intrinsic width, and only the desktop rail is icon-only', () => {
  const css = source('src/styles/list-toolbar.css')
  assert.match(css, /\.listening-library \.library-action-rail,\s*\.library-panel \.library-action-rail \{ min-width:max-content; \}/)
  assert.match(css, /\.listening-library \.organizer-controls > button,\s*\.library-panel \.organizer-controls > button \{[^}]*width:auto;min-width:var\(--rail-icon\);max-width:none;padding:0 9px;/)
  assert.match(css, /:root\[data-layout="desktop"\] \.library-panel \.library-action-rail \.organizer-label \{ display:none; \}/)
  assert.match(css, /:root\[data-layout="mobile"\] \.library-panel \.library-action-rail \.organizer-label,\s*:root\[data-layout="mobile"\] \.listening-library \.library-action-rail \.organizer-label \{ display:inline; \}/)
  assert.match(css, /:root\[data-layout="mobile"\] \.library-panel \.library-action-rail > \.organizer-controls > button,\s*:root\[data-layout="mobile"\] \.listening-library \.library-action-rail > \.organizer-controls > button \{[^}]*white-space:nowrap;/)
  assert.match(css, /:root\[data-layout="mobile"\] \.library-panel \.section-heading > \.sidebar-collapse,\s*:root\[data-layout="mobile"\] \.library-panel \.collections-heading > \.collections-collapse \{ white-space:nowrap;min-width:max-content/)
})
