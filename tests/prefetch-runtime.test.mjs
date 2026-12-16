import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {build} from 'esbuild'

const compiled = await build({
  entryPoints: ['src/features/player/importedPrefetchRuntime.ts'],
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node',
  plugins: [
    {
      name: 'prefetch-runtime-stubs',
      setup(b) {
        const resolve = /(playerStore|offlinePlayback|accountScope|desktopApi|importedPending|importMatchPrefetch|importedResolution)$/
        b.onResolve({filter: resolve}, a => ({path: a.path.split('/').at(-1), namespace: 'fixture'}))
        b.onLoad({filter: /.*/, namespace: 'fixture'}, ({path}) => ({
          contents: {
            playerStore: `export const usePlayerStore={getState:()=>globalThis.__p.player,subscribe(fn){globalThis.__p.playerListener=fn;return ()=>{globalThis.__p.playerListener=undefined}}}`,
            offlinePlayback: `export const useOfflinePlayback={getState:()=>globalThis.__p.offline,subscribe(fn){globalThis.__p.offlineListener=fn;return ()=>{globalThis.__p.offlineListener=undefined}}}`,
            accountScope: `export const accountEpoch=()=>globalThis.__p.epoch`,
            desktopApi: `export const inDesktopShell=true`,
            importedPending: `export const isPendingImportTrack=t=>t.id.startsWith('entry:')`,
            importedResolution: `export const installImportedPlaybackResolution=()=>()=>{}`,
            importMatchPrefetch: `
              export const prefetchedImportMatch=e=>globalThis.__p.cache.get(e.entryId)
              export const inFlightImportMatch=e=>globalThis.__p.inFlight?.get(e.entryId)
              export const prefetchImportMatch=(e,signal)=>globalThis.__p.prefetch(e,signal)
              export const prefetchBackoffPending=()=>Boolean(globalThis.__p.backoff)
              export const prefetchRetryAt=()=>globalThis.__p.retryAt||0`
          }[path]
        }))
      }
    }
  ]
})

const entry = i => ({entryId: `entry:${i}`, playlistId: 'import:x', order: i, song: {title: `S${i}`, artists: []}, revision: 'r1'})
const pendingTrack = i => ({id: `entry:${i}`, importedEntry: entry(i)})
const boundTrack = i => ({id: `bilibili:BVtest:${i}`})

function setup() {
  const state = {
    epoch: 1,
    cache: new Map(),
    inFlight: new Map(),
    calls: [],
    signals: [],
    player: {current: boundTrack(0), queue: [boundTrack(0), pendingTrack(1), boundTrack(2), pendingTrack(3), pendingTrack(5)], status: 'playing'},
    offline: {offline: false},
    backoff: false,
    retryAt: 0,
    prefetch(entry, signal) {
      state.calls.push(entry.entryId)
      state.signals.push(signal)
      return new Promise(resolve => {
        state.pending.push({entry, signal, settle: value => {
          if (value) state.cache.set(entry.entryId, {choice: value})
          resolve(value)
        }})
      })
    },
    pending: []
  }
  globalThis.__p = state
  globalThis.window = new EventTarget()
  const module = {exports: {}}
  new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports)
  state.stop = module.exports.startImportedBackgroundMatching()
  state.update = patch => {
    const previous = state.player
    state.player = {...state.player, ...patch}
    state.playerListener?.(state.player, previous)
  }
  state.settle = async (value = {track: {id: 'bilibili:BV1:1'}}) => {
    const index = state.pending.findIndex(item => !item.signal.aborted)
    const item = index >= 0 ? state.pending.splice(index, 1)[0] : state.pending.shift()
    assert.ok(item, 'a prefetch call is pending')
    item.settle(value)
    await new Promise(setImmediate)
  }
  state.ready = async () => {
    await new Promise(setImmediate)
    return state.pending.length
  }
  return state
}
const tick = () => new Promise(resolve => setImmediate(resolve))

test('warms every pending row after the playing song, in order, to the end of the queue', async () => {
  const p = setup()
  await tick()
  assert.deepEqual(p.calls, ['entry:1'])
  await p.settle()
  assert.deepEqual(p.calls, ['entry:1', 'entry:3'])
  await p.settle()
  assert.deepEqual(p.calls, ['entry:1', 'entry:3', 'entry:5'])
  await p.settle()
  assert.deepEqual(p.calls, ['entry:1', 'entry:3', 'entry:5'])
  p.stop()
})

test('starting in the middle only warms the rows after the current song', async () => {
  const p = setup()
  const queue = [...p.player.queue, pendingTrack(6)]
  const before = p.calls.length
  p.update({current: pendingTrack(3), queue})
  await tick()
  // The previous in-flight lookup was cancelled; the new current row's
  // followers come first.
  assert.equal(p.calls.at(-1), 'entry:5')
  await p.settle()
  await tick()
  assert.equal(p.calls.at(-1), 'entry:6')
  assert.ok(!p.calls.slice(before).includes('entry:1'))
  p.stop()
})

test('only one lookup runs at a time even when playback state changes', async () => {
  const p = setup()
  await tick()
  assert.equal(p.pending.length, 1)
  p.update({status: 'paused'})
  p.update({status: 'playing'})
  p.update({queue: [...p.player.queue, pendingTrack(9)]})
  await tick()
  assert.equal(p.pending.filter(item => !item.signal.aborted).length, 1)
  await p.settle()
  assert.ok(p.calls.length >= 2)
  p.stop()
})

test('a rate limit waits for the backoff once and resumes without polling', async t => {
  t.mock.timers.enable({apis: ['Date', 'setTimeout'], now: 1_000_000})
  const p = setup()
  p.backoff = false
  await tick()
  await tick()
  assert.equal(p.calls.length, 1)
  // A limited lookup returns undefined without a cached result.
  p.backoff = true
  p.retryAt = 1_005_000
  await p.settle(undefined)
  await tick()
  await tick()
  assert.equal(p.calls.length, 1)
  p.backoff = false
  t.mock.timers.tick(5051)
  await tick()
  assert.equal(p.calls.length, 2)
  t.mock.timers.reset()
  p.stop()
})

test('a transient failure moves to the following row instead of retrying in a loop', async () => {
  const p = setup()
  await tick()
  await p.settle(undefined)
  await tick()
  assert.deepEqual(p.calls, ['entry:1', 'entry:3'])
  await p.settle()
  assert.deepEqual(p.calls, ['entry:1', 'entry:3', 'entry:5'])
  p.stop()
})

test('changing song aborts the old lookup and resumes from the new current row', async () => {
  const p = setup()
  await tick()
  const first = p.pending[0]
  p.update({current: boundTrack(2)})
  assert.equal(first.signal.aborted, true)
  await tick()
  assert.equal(p.calls.at(-1), 'entry:3')
  p.stop()
})

test('disposing stops queued lookups and removes listeners', async () => {
  const p = setup()
  await tick()
  const first = p.pending[0]
  p.stop()
  assert.equal(first.signal.aborted, true)
  assert.equal(p.playerListener, undefined)
  assert.equal(p.offlineListener, undefined)
})
