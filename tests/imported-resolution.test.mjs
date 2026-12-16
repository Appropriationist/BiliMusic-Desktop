import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {build} from 'esbuild'

// Playback-time resolution and background import prefetch, against an
// in-memory canonical store and stubbed search services.
let state
function reset() {
  state = {
    entries: [],
    session: 's1',
    epoch: 1,
    search: async () => undefined,
    binds: [],
    trackLists: {}
  }
  globalThis.__r = state
}
reset()

const stubs = {
  desktopApi: `export const inDesktopShell = true;
    export const listPlaylistTracks = async playlistId => globalThis.__r.trackLists[playlistId] || [];`,
  accountScope: `export const accountEpoch = () => globalThis.__r.epoch;`,
  importedEntries: `
    export const loadImportedEntries = async () => ({session: globalThis.__r.session, entries: globalThis.__r.entries.map(e => ({...e}))});
    export const bindImportedEntries = async (playlistId, changes, session) => {
      const r = globalThis.__r; r.binds.push({playlistId, changes, session});
      if (r.bindError) throw r.bindError;
      const entry = r.entries.find(e => e.entryId === changes[0].entryId);
      if (!entry || entry.revision !== changes[0].expectedRevision || entry.trackId) throw new Error('这首歌已更新，请刷新');
      entry.trackId = changes[0].track.id; entry.mode = changes[0].mode; entry.revision = 'r2';
      return {session: r.session, entries: r.entries.map(e => ({...e}))};
    };`,
  playlistImport: `
    let blockedUntil = 0;
    export const importSearchBlockedUntil = () => blockedUntil;
    export const findImportMatch = async (song, signal, playback) => {
      const r = globalThis.__r; r.searchCalls = (r.searchCalls || 0) + 1;
      if (r.searchBlocked) { const error = new Error('B 站暂时限制了搜索'); error.code = 'bili_rate_limited'; throw error; }
      return r.search(song, signal, playback);
    };`,
  playlistImportPolicy: `export const isImportRateLimit = e => e?.code === 'bili_rate_limited';`,
  biliRequestStatus: `export const biliRequestPause = () => undefined; export const biliPauseMessage = () => 'B 站限制了请求';`,
  userErrors: `export const commandErrorMessage = (e, f) => e?.message || f;`
}

const out = await build({
  stdin: {
    contents: `export {installImportedPlaybackResolution} from './src/features/player/importedResolution'; export {resolveImportedForPlayback, setImportedPlaybackResolver} from './src/features/player/importedResolutionBridge'; export {prefetchImportMatch, prefetchedImportMatch, inFlightImportMatch, clearPrefetchedMatches, prefetchQueueLength} from './src/features/player/importMatchPrefetch'; export {importResolutionFailure, clearImportResolutionFailures} from './src/features/player/importResolutionState';`,
    resolveDir: process.cwd()
  },
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node',
  plugins: [{
    name: 'boundaries',
    setup(b) {
      for (const [key, source] of Object.entries(stubs)) {
        b.onResolve({filter: new RegExp(`(^|/)${key}$`)}, () => ({path: key, namespace: 'stub'}))
        b.onLoad({filter: /.*/, namespace: 'stub'}, ({path}) => ({contents: stubs[path]}))
      }
    }
  }]
})
const m = {exports: {}}
new Function('require', 'module', 'exports', out.outputFiles[0].text)(createRequire(import.meta.url), m, m.exports)
const a = m.exports
globalThis.window = {addEventListener() {}}

const song = {sourceId: 'qq:1', title: '晴天', artists: ['周杰伦'], durationSeconds: 269}
const entry = (extra = {}) => ({entryId: 'entry:5', playlistId: 'import:x', order: 0, song, revision: 'r1', ...extra})
const choice = {track: {id: 'bilibili:BV1GJ411x7h7:1', source: {provider: 'bilibili', bvid: 'BV1GJ411x7h7', cid: 1, page: 1}, title: '晴天', durationSeconds: 269, liked: false}, evidence: {bvid: 'BV1GJ411x7h7', cid: 1, detailsVerified: true}}
const abort = () => new AbortController().signal

test('playing an unbound entry searches once, binds it automatically, and returns the playable track', async () => {
  reset()
  globalThis.__r.entries = [entry()]
  globalThis.__r.search = async () => choice
  globalThis.__r.trackLists['import:x'] = [{...choice.track, importedEntry: entry({trackId: choice.track.id, mode: 'automatic', revision: 'r2'})}]
  a.installImportedPlaybackResolution()
  const outcome = await a.resolveImportedForPlayback(entry(), abort())
  assert.equal(outcome.kind, 'matched')
  assert.equal(outcome.entry.trackId, choice.track.id)
  assert.equal(outcome.track.id, choice.track.id)
  assert.equal(globalThis.__r.binds.length, 1)
  assert.equal(globalThis.__r.binds[0].changes[0].mode, 'automatic')
  assert.equal(globalThis.__r.searchCalls, 1)
})

test('a manual replacement that wins while searching is followed instead of overwritten', async () => {
  reset()
  const manualTrack = {...choice.track, id: 'bilibili:BVmanual00001:2'}
  const canonical = entry()
  globalThis.__r.entries = [canonical]
  globalThis.__r.search = async () => {
    canonical.trackId = manualTrack.id; canonical.mode = 'manual'; canonical.revision = 'r2'
    return choice
  }
  globalThis.__r.trackLists['import:x'] = [{...manualTrack, importedEntry: canonical}]
  a.installImportedPlaybackResolution()
  const outcome = await a.resolveImportedForPlayback(canonical, abort())
  assert.equal(outcome.kind, 'matched')
  assert.equal(outcome.entry.trackId, manualTrack.id)
  assert.equal(globalThis.__r.binds.length, 0)
})

test('a stale revision rejects the automatic bind and falls back to the canonical binding', async () => {
  reset()
  const current = entry()
  globalThis.__r.entries = [current]
  globalThis.__r.search = async () => {
    current.trackId = choice.track.id; current.mode = 'manual'; current.revision = 'r9'
    return choice
  }
  globalThis.__r.bindError = new Error('这首歌已更新，请刷新')
  globalThis.__r.trackLists['import:x'] = [{...choice.track, importedEntry: current}]
  a.installImportedPlaybackResolution()
  const outcome = await a.resolveImportedForPlayback(entry(), abort())
  assert.equal(outcome.kind, 'matched')
  assert.equal(globalThis.__r.binds.length, 0)
})

test('a rate-limited search fails fast with the shared pause message and records the reason', async () => {
  reset()
  globalThis.__r.entries = [entry()]
  globalThis.__r.searchBlocked = true
  a.installImportedPlaybackResolution()
  const outcome = await a.resolveImportedForPlayback(entry(), abort())
  assert.equal(outcome.kind, 'unmatched')
  assert.match(outcome.message, /限制了搜索/)
  assert.match(a.importResolutionFailure('entry:5'), /限制了搜索/)
  a.clearImportResolutionFailures()
  assert.equal(a.importResolutionFailure('entry:5'), undefined)
})

test('a prefetched match is reused by playback and cached per entry revision', async () => {
  reset()
  globalThis.__r.entries = [entry()]
  let calls = 0
  globalThis.__r.search = async () => {
    calls++
    return choice
  }
  const signal = abort()
  const first = await a.prefetchImportMatch(entry(), signal)
  assert.equal(first.track.id, choice.track.id)
  assert.equal(a.prefetchedImportMatch(entry()).choice.track.id, choice.track.id)
  assert.equal(a.prefetchedImportMatch({...entry(), revision: 'r2'}), undefined)
  assert.equal(calls, 1)
  a.clearPrefetchedMatches()
  assert.equal(a.prefetchedImportMatch(entry()), undefined)
})

test('prefetch stops and drops queued work after a rate limit', async () => {
  reset()
  const one = entry()
  const two = {...entry(), entryId: 'entry:6', order: 1}
  globalThis.__r.entries = [one, two]
  let calls = 0
  globalThis.__r.search = async () => {
    calls++
    if (calls === 1) { const error = new Error('B 站暂时限制了搜索'); error.code = 'bili_rate_limited'; throw error }
    return choice
  }
  await a.prefetchImportMatch(one, abort())
  await a.prefetchImportMatch(two, abort())
  assert.equal(calls, 1)
  assert.equal(a.prefetchQueueLength(), 0)
  a.clearPrefetchedMatches()
})

test('more than 120 warmed entries are all retained in the in-memory cache', async () => {
  reset()
  const entries = Array.from({length: 130}, (_, i) => ({
    entryId: `entry:${i}`,
    playlistId: 'import:x',
    order: i,
    song: {sourceId: `qq:${i}`, title: `S${i}`, artists: ['A'], durationSeconds: 200},
    revision: 'r1'
  }))
  globalThis.__r.entries = entries
  globalThis.__r.search = async () => choice
  for (const value of entries) await a.prefetchImportMatch(value, abort())
  assert.ok(a.prefetchedImportMatch(entries[0])?.choice, 'the first entry survives 129 later lookups')
  assert.ok(a.prefetchedImportMatch(entries[129])?.choice)
  a.clearPrefetchedMatches()
})

test('the resolver is absent until installed and reports a clear message', async () => {
  reset()
  globalThis.__r.entries = [entry()]
  a.setImportedPlaybackResolver(undefined)
  const outcome = await a.resolveImportedForPlayback(entry(), abort())
  assert.equal(outcome.kind, 'unmatched')
  assert.match(outcome.message, /暂不支持自动匹配/)
})
