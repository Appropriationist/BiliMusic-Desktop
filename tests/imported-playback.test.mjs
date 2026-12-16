import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {build} from 'esbuild'

const output = await build({
  stdin: {
    contents: `export * from './src/features/player/playerStore'; export {setImportedPlaybackResolver} from './src/features/player/importedResolutionBridge'; export {useContentVisibility} from './src/services/contentVisibility'; export {indexOfflineTracks,useOfflinePlayback} from './src/features/player/offlinePlayback'`,
    resolveDir: process.cwd()
  },
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node',
  external: ['zustand', 'zustand/middleware'],
  plugins: [
    {
      name: 'visibility-boundary',
      setup(b) {
        b.onResolve({filter: /services\/contentVisibility$/}, () => ({path: 'visibility', namespace: 'visibility-test'}))
        b.onLoad({filter: /.*/, namespace: 'visibility-test'}, () => ({contents: `import {create} from 'zustand'; export const useContentVisibility=create(()=>({session:'test-session',rules:[]})); export const ensureVisibility=async()=>{};`}))
      }
    },
    {
      name: 'desktop-boundary',
      setup(b) {
        b.onResolve({filter: /services\/desktopApi$/}, () => ({path: 'desktop-api', namespace: 'test'}))
        b.onResolve({filter: /^@tauri-apps\/api\/core$/}, () => ({path: 'core-api', namespace: 'test'}))
        b.onLoad({filter: /.*/, namespace: 'test'}, () => ({
          contents: `export const inDesktopShell = true;
            export const recordPlayedTrack = async track => track;
            export const getVideoParts = async () => ({parts: []});
            export const getTrackPlaybackUrl = async track => 'local://' + track.id;
            export const getTrackPlaybackPlan = async track => ({url: 'local://' + track.id});
            export const isTauri = () => true;
            export const invoke = async () => null;
            export const addPluginListener = async () => ({unregister: () => {}});
            export const removePluginListener = async () => {};
            export class Channel {}`
        }))
      }
    }
  ]
})

function setup() {
  const listeners = {}
  const storage = new Map()
  globalThis.window = {addEventListener: (name, fn) => (listeners[name] = fn), dispatchEvent() {}}
  globalThis.localStorage = {getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key)}
  globalThis.Audio = class {
    src = ''
    currentTime = 0
    volume = 1
    paused = true
    duration = 120
    handlers = new Map()
    addEventListener(name, fn) {
      this.handlers.set(name, new Set([...(this.handlers.get(name) || []), fn]))
    }
    pause() {}
    load() {}
    removeAttribute() {}
    async play() {
      this.paused = false
    }
  }
  const module = {exports: {}}
  new Function('require', 'module', 'exports', output.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports)
  return module.exports
}

const nextTrack = {id: 'bilibili:BVnext000001:2', source: {provider: 'bilibili', bvid: 'BVnext000001', cid: 2, page: 1}, title: '下一首', durationSeconds: 200, liked: false}
const bound = {id: 'bilibili:BVfound00001:1', source: {provider: 'bilibili', bvid: 'BVfound00001', cid: 1, page: 1}, title: '匹配到的视频', durationSeconds: 210, liked: false}
const entry = {entryId: 'entry:abc', playlistId: 'import:x', order: 0, song: {sourceId: 'qq:1', title: '待匹配歌曲', artists: ['歌手'], album: '专辑', coverUrl: 'https://cover/1.jpg', durationSeconds: 210}, revision: 'r1'}
const placeholder = {id: entry.entryId, source: {provider: 'bilibili', bvid: '', cid: 0, page: 0}, title: entry.song.title, displayTitle: entry.song.title, artist: '歌手', album: '专辑', coverUrl: entry.song.coverUrl, durationSeconds: 210, liked: false, importedEntry: entry}

test('playing a pending imported row resolves it first, then replaces the queue slot with the bound video', async () => {
  const m = setup()
  let pendingResolve
  m.setImportedPlaybackResolver(async (row, signal) => {
    pendingResolve = () => ({kind: 'matched', entry: {...row, trackId: bound.id, mode: 'automatic', revision: 'r2'}, track: bound})
    return pendingResolve()
  })
  await m.usePlayerStore.getState().playFromList([placeholder, nextTrack], placeholder.id)
  const state = m.usePlayerStore.getState()
  assert.equal(state.current.id, bound.id)
  assert.equal(state.current.title, '待匹配歌曲')
  assert.equal(state.current.source.bvid, 'BVfound00001')
  assert.deepEqual(state.queue.map(t => t.source.bvid), ['BVfound00001', 'BVnext000001'])
  assert.deepEqual(state.queueBase.map(t => t.source.bvid), ['BVfound00001', 'BVnext000001'])
  assert.equal(state.current.importedEntry.trackId, bound.id)
})

test('a failed match leaves the placeholder in the queue with an error and a hint', async () => {
  const m = setup()
  m.setImportedPlaybackResolver(async () => ({kind: 'unmatched', entry, message: '没有找到匹配的视频，请更换视频'}))
  await m.usePlayerStore.getState().playFromList([placeholder, nextTrack], placeholder.id)
  const state = m.usePlayerStore.getState()
  assert.equal(state.status, 'error')
  assert.match(state.error.message, /没有找到匹配的视频/)
  assert.equal(state.current.id, placeholder.id)
  assert.deepEqual(state.queue.map(t => t.id), [placeholder.id, nextTrack.id])
})

test('a match is not started for ordinary tracks', async () => {
  const m = setup()
  let calls = 0
  m.setImportedPlaybackResolver(async () => {
    calls++
    return {kind: 'matched', entry, track: bound}
  })
  await m.usePlayerStore.getState().play(nextTrack)
  assert.equal(calls, 0)
  assert.equal(m.usePlayerStore.getState().current.id, nextTrack.id)
})
