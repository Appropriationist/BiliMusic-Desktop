import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {build} from 'esbuild'

// Placeholder-row presentation and ordering: pure domain behavior.
const domain = await build({
  stdin: {contents: "export * from './src/domain/importedPending'", resolveDir: process.cwd()},
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node'
})
const dm = {exports: {}}
new Function('require', 'module', 'exports', domain.outputFiles[0].text)(createRequire(import.meta.url), dm, dm.exports)
const {pendingImportTrack, mergeImportedTracks, isPendingImportTrack} = dm.exports

const song = (id, title, extra = {}) => ({sourceId: id, title, artists: ['Artist'], album: 'Album', coverUrl: `https://cover/${id}.jpg`, durationSeconds: 200, ...extra})
const entry = (order, extra = {}) => ({entryId: `entry:${order}`, playlistId: 'import:list', order, song: song(String(order), `Song ${order}`), revision: 'r1', ...extra})
const bound = (order, id, extra = {}) => entry(order, {trackId: id, mode: 'automatic', ...extra})
const track = (id, extra = {}) => ({id, source: {provider: 'bilibili', bvid: `BV${id}`, cid: 1, page: 1}, title: `Title ${id}`, durationSeconds: 210, liked: false, importedEntry: entry(0, {trackId: id, mode: 'automatic'}), ...extra})

test('an unbound imported row is a placeholder carrying source metadata and entry identity', () => {
  const row = entry(4)
  const placeholder = pendingImportTrack(row)
  assert.equal(isPendingImportTrack(placeholder), true)
  assert.equal(placeholder.id, row.entryId)
  assert.equal(placeholder.title, 'Song 4')
  assert.equal(placeholder.artist, 'Artist')
  assert.equal(placeholder.album, 'Album')
  assert.equal(placeholder.coverUrl, 'https://cover/4.jpg')
  assert.equal(placeholder.durationSeconds, 200)
  assert.equal(placeholder.importedEntry, row)
  assert.equal(placeholder.source.bvid, '')
  assert.equal(placeholder.source.cid, 0)
})

test('source order keeps bound and pending rows interleaved and hand-added tracks last', () => {
  const entries = [entry(0), bound(1, 'vt1'), entry(2)]
  const video = track('vt1')
  const manual = {...track('manual'), importedEntry: undefined, source: {...track('manual').source, bvid: 'BVmanual'}}
  const merged = mergeImportedTracks([video, manual], entries)
  assert.deepEqual(merged.map(row => row.id), ['entry:0', 'vt1', 'entry:2', 'manual'])
  assert.equal(isPendingImportTrack(merged[0]), true)
  assert.equal(merged[1], video)
})

test('a saved custom order wins over source order and replaces bound slots by track identity', () => {
  const entries = [entry(0), bound(1, 'vt1')]
  const video = track('vt1')
  // Register says track slot first, then pending entry (e.g. dragged to the top).
  const merged = mergeImportedTracks([video], entries, ['vt1', 'entry:0'])
  assert.deepEqual(merged.map(row => row.id), ['vt1', 'entry:0'])
})

test('a bound entry whose track is not in the playlist_tracks projection is not shown twice or lost', () => {
  const entries = [bound(0, 'vt1'), entry(1)]
  // playlist_tracks carries the bound track; if it were missing, the entry is not invented as pending.
  const merged = mergeImportedTracks([], entries)
  assert.deepEqual(merged.map(row => row.id), ['entry:1'])
})

test('imported entry presentation maps back to the placeholder for open entries only', () => {
  const placeholder = pendingImportTrack(entry(3))
  assert.equal(isPendingImportTrack({...placeholder, id: 'bilibili:BV1GJ411x7h7:2'}), false)
})
