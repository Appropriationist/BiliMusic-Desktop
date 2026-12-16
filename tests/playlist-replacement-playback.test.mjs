import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {createRequire} from 'node:module'
const compiled = await build({
  stdin: {contents: `export {refreshPlaylistPlayback} from './src/features/player/playlistPlayback'`, resolveDir: process.cwd()},
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node',
  plugins: [
    {
      name: 'player-boundary',
      setup(b) {
        b.onResolve({filter: /\/playerStore$/}, () => ({path: 'store', namespace: 'fixture'}))
        b.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({
          contents: `export const playbackIntent=()=>globalThis.f.intent;export const usePlayerStore={getState:()=>globalThis.f.state,setState:patch=>Object.assign(globalThis.f.state,typeof patch==='function'?patch(globalThis.f.state):patch)};`
        }))
      }
    }
  ]
})
const module = {exports: {}}
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports)
const {refreshPlaylistPlayback} = module.exports
const raw = (id, bvid) => ({id, source: {provider: 'bilibili', bvid, cid: 1, page: 1}, title: id, durationSeconds: 200, liked: false})
function reset(state) {
  globalThis.f = {intent: 1, state: {queue: [], queueBase: [], queueOrigins: {}, current: null, status: 'paused', play: async () => {throw Error('unexpected restart')}, ...state}}
}
test('a failed current row replaced by another video takes the new slot and starts from zero', async () => {
  const old = raw('old', 'BVOLD'), target = raw('next', 'BVNEXT'), other = raw('other', 'BVOTHER')
  const starts = []
  reset({queue: [other, old], queueBase: [other, old], current: old, status: 'error', progressSeconds: 88, error: {message: '404'}})
  globalThis.f.state.play = async (track, position) => starts.push([track.id, position])
  refreshPlaylistPlayback(old, target, 1)
  await Promise.resolve()
  assert.equal(globalThis.f.state.current.id, 'next')
  assert.equal(globalThis.f.state.current.source.bvid, 'BVNEXT')
  assert.equal(globalThis.f.state.queue[1].id, 'next')
  assert.equal(globalThis.f.state.queueBase[1].id, 'next')
  assert.equal(globalThis.f.state.queue[0].id, 'other')
  assert.equal(globalThis.f.state.progressSeconds, 0)
  assert.equal(globalThis.f.state.error, null)
  assert.deepEqual(starts, [['next', 0]])
})
test('a playing current row restarts from zero with the replacement source', async () => {
  const old = raw('old', 'BVOLD'), target = raw('next', 'BVNEXT')
  const starts = []
  reset({queue: [old], queueBase: [old], current: old, status: 'playing', progressSeconds: 88})
  globalThis.f.state.play = async (track, position) => starts.push([track.id, position])
  refreshPlaylistPlayback(old, target, 1)
  await Promise.resolve()
  assert.deepEqual(starts, [['next', 0]])
})
test('a paused current row is updated without starting playback', async () => {
  const old = raw('old', 'BVOLD'), target = raw('next', 'BVNEXT')
  reset({queue: [old], queueBase: [old], current: old, status: 'paused', progressSeconds: 88})
  refreshPlaylistPlayback(old, target, 1)
  assert.equal(globalThis.f.state.current.id, 'next')
  assert.equal(globalThis.f.state.status, 'paused')
  assert.equal(globalThis.f.state.progressSeconds, 0)
})
test('a completed replacement cannot hijack a newer play intent', () => {
  const old = raw('old', 'BVOLD'), target = raw('next', 'BVNEXT'), newer = raw('newer', 'BVNEWER')
  reset({queue: [old], queueBase: [old], current: newer, status: 'playing'})
  globalThis.f.intent = 3
  refreshPlaylistPlayback(old, target, 1)
  assert.equal(globalThis.f.state.current, newer)
  assert.equal(globalThis.f.state.queue[0].id, 'next')
})
test('keepExisting keeps the target in its original slot and removes the replaced row', () => {
  const old = raw('old', 'BVOLD'), target = raw('next', 'BVNEXT'), other = raw('other', 'BVOTHER')
  reset({queue: [old, other, target], queueBase: [old, other, target], current: old, status: 'paused'})
  refreshPlaylistPlayback(old, target, 1, true)
  assert.deepEqual(globalThis.f.state.queue.map(t => t.id), ['other', 'next'])
  assert.equal(globalThis.f.state.queueBase.map(t => t.id).join(), 'other,next')
})
test('moving to the replaced slot collapses a duplicate target without leaving two copies', () => {
  const old = raw('old', 'BVOLD'), target = raw('next', 'BVNEXT'), other = raw('other', 'BVOTHER')
  reset({queue: [old, other, target], queueBase: [old, other, target], current: other, status: 'paused'})
  refreshPlaylistPlayback(old, target, 1, false)
  assert.deepEqual(globalThis.f.state.queue.map(t => t.id), ['next', 'other'])
  assert.equal(globalThis.f.state.current.id, 'other')
})
test('an unrelated playlist replacement leaves the queue alone', () => {
  const old = raw('old', 'BVOLD'), target = raw('next', 'BVNEXT'), current = raw('current', 'BVCUR')
  reset({queue: [current], queueBase: [current], current, status: 'playing'})
  refreshPlaylistPlayback(old, target, 1)
  assert.equal(globalThis.f.state.queue.length, 1)
  assert.equal(globalThis.f.state.current, current)
})
