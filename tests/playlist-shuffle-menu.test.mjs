import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {build} from 'esbuild'
const require = createRequire(import.meta.url)
const {QueryClient, QueryClientProvider} = require('@tanstack/react-query')
const result = await build({
  stdin: {
    contents: `export {PlaylistMenu} from './src/features/library/PlaylistEntry'`,
    resolveDir: process.cwd()
  },
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node',
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', '@tanstack/react-query'],
  loader: {'.css': 'empty', '.png': 'dataurl'},
  plugins: [
    {
      name: 'menu-boundaries',
      setup(b) {
        const mocks = {
          ActionMenu: `import {createElement} from 'react';export const ActionMenu=({children})=>createElement('aside',null,children(()=>{}))`,
          Contributions: `export const ExtensionCommands=()=>null`,
          LibraryArtworkEntry: `export const LibraryArtworkEntry=()=>null`,
          playerStore: `export const usePlayerStore={getState:()=>({playAll:async()=>{}})};`,
          core: `export const isTauri=()=>false;export const invoke=async()=>null;export class Channel {}`
        }
        b.onResolve({filter: /@tauri-apps\/api\/core$/}, () => ({path: 'core', namespace: 'fixture'}))
        b.onResolve({filter: /\/(ActionMenu|Contributions|LibraryArtworkEntry|playerStore)$/}, a => ({path: a.path.split('/').at(-1), namespace: 'fixture'}))
        b.onLoad({filter: /.*/, namespace: 'fixture'}, a => ({contents: mocks[a.path], loader: 'js'}))
      }
    }
  ]
})
const m = {exports: {}}
new Function('require', 'module', 'exports', result.outputFiles[0].text)(require, m, m.exports)
const {PlaylistMenu} = m.exports
const client = new QueryClient({defaultOptions: {queries: {staleTime: Infinity, retry: false}}})
const render = playlist => renderToStaticMarkup(createElement(QueryClientProvider, {client}, createElement(PlaylistMenu, {playlist})))

test('an editable playlist menu offers 打乱歌单 after 播放全部 and 下一首播放, with an icon', () => {
  const html = render({id: 'custom', name: '我喜欢', isSystem: false, trackCount: 28})
  const items = [...html.matchAll(/<button[^>]*role="menuitem"[^>]*>([^<]*)<(svg|span)/g)]
  assert.ok(items.length >= 3)
  const labels = [...html.matchAll(/role="menuitem"[^>]*>(.*?)<\/button>/g)].map(match => match[1])
  const shuffled = labels.find(label => label.includes('打乱歌单'))
  assert.ok(shuffled, '打乱歌单 is offered')
  assert.match(shuffled, /^<svg/)
  assert.match(shuffled, /lucide-list-shuffle/)
  const playAll = labels.findIndex(label => label.includes('播放全部'))
  const playNext = labels.findIndex(label => label.includes('下一首播放'))
  const shuffle = labels.findIndex(label => label.includes('打乱歌单'))
  assert.ok(playAll >= 0 && playNext > playAll && shuffle > playNext)
})

test('a playlist with fewer than two songs cannot be shuffled, and linked/system playlists do not expose it', () => {
  const one = render({id: 'custom', name: '单曲', isSystem: false, trackCount: 1})
  const oneShuffle = one.split('<button').find(part => part.includes('打乱歌单'))
  assert.ok(oneShuffle)
  assert.match(oneShuffle.slice(0, oneShuffle.indexOf('>')), /disabled/)
  const linked = render({id: 'custom', name: 'B站收藏夹', isSystem: false, trackCount: 10, biliFolderId: 42})
  assert.equal(linked.includes('打乱歌单'), false)
  const system = render({id: 'system:other', name: '系统', isSystem: true, trackCount: 10})
  assert.equal(system.includes('打乱歌单'), false)
})

test('favorites keep the shuffle action', () => {
  const html = render({id: 'system:favorites', name: '我喜欢', isSystem: true, trackCount: 28})
  assert.ok(html.includes('打乱歌单'))
})
