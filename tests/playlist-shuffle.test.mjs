import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
const built = await build({entryPoints: ['src/domain/playlistShuffle.ts'], bundle: true, write: false, format: 'cjs'})
const module = {exports: {}}
new Function('module', 'exports', built.outputFiles[0].text)(module, module.exports)
const {shufflePlaylistOrder, shufflePlaylistPlan, leadArtist} = module.exports

const rng = seed => () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 4294967296
}
const rows = artists => artists.map((artist, index) => ({id: `track-${index}`, artist, bvid: `BV${index}`}))

test('a shuffled playlist is a permutation of the same rows and never loses or duplicates one', () => {
  const source = rows(Array.from({length: 40}, (_, i) => (i < 28 ? '杨千嬅' : `歌手${i % 3}`)))
  for (let seed = 1; seed <= 40; seed++) {
    const ordered = shufflePlaylistOrder(source, rng(seed))
    assert.equal(ordered.length, source.length)
    assert.deepEqual([...ordered].sort(), source.map(row => row.id).sort())
    assert.notDeepEqual(ordered, source.map(row => row.id))
  }
})

test('the shuffle keeps one singer from filling the whole list when other singers exist', () => {
  const source = rows([...Array(20).fill('杨千嬅'), '王菲', '陈奕迅', '杨千嬅', '王菲', '陈奕迅'])
  const ordered = shufflePlaylistOrder(source, rng(7))
  const byId = new Map(source.map(row => [row.id, row]))
  let same = 0
  for (let i = 1; i < ordered.length; i++) if (byId.get(ordered[i]).artist === byId.get(ordered[i - 1]).artist) same++
  // 24 rows, 22 of them one singer: some adjacency is unavoidable, but the
  // other singers must break up the run instead of tailing it.
  assert.ok(same <= 20, `adjacent same-artist pairs: ${same}`)
  assert.ok(ordered.some((id, i) => i > 0 && i < 22 && byId.get(id).artist !== '杨千嬅'))
})

test('a collaboration belongs to the singer leading the credit, and unknown artists never group', () => {
  assert.equal(leadArtist('杨千嬅 / 刘惜君'), '杨千嬅')
  assert.equal(leadArtist('杨千嬅、刘惜君'), '杨千嬅')
  assert.equal(leadArtist('杨千嬅 feat. 刘惜君'), '杨千嬅')
  const source = rows(['杨千嬅', '杨千嬅 / 刘惜君', '杨千嬅 & 刘惜君'])
  const ordered = shufflePlaylistOrder(source, rng(2))
  assert.equal(ordered.length, 3)
  const unknown = [{id: 'a', artist: '', bvid: ''}, {id: 'b', artist: ''}, {id: 'c', artist: '', bvid: ''}]
  assert.deepEqual([...shufflePlaylistOrder(unknown, rng(3))].sort(), ['a', 'b', 'c'])
})

test('fewer than two rows are returned as-is, and the input array is not mutated', () => {
  const source = Object.freeze([Object.freeze({id: 'one', artist: '杨千嬅', bvid: 'BV1'})])
  assert.deepEqual(shufflePlaylistOrder(source), ['one'])
  assert.deepEqual(shufflePlaylistOrder([], rng(1)), [])
  const two = rows(['杨千嬅', '杨千嬅'])
  const copy = two.map(row => row.id)
  shufflePlaylistOrder(two, rng(5))
  assert.deepEqual(two.map(row => row.id), copy)
})

test('two rows always change order, even when the first draw already equals the input order', () => {
  const two = rows(['杨千嬅', '王菲'])
  // A zero random source makes Fisher-Yates keep the input order on every
  // draw, which is the exact case where the old fallback swapped index 0 with
  // itself and returned the unchanged list.
  assert.deepEqual(shufflePlaylistOrder(two, () => 0), ['track-1', 'track-0'])
})

test('an imported playlist plan contains only its bound rows, not pending entries', () => {
  const plan = shufflePlaylistPlan(
    'import:00000000-0000-0000-0000-000000000001',
    [
      {id: 'entry:pending-1', artist: '杨千嬅'},
      {id: 'bilibili:BV1:1', artist: '杨千嬅', bvid: 'BV1'},
      {id: 'bilibili:BV2:2', artist: '王菲', bvid: 'BV2'}
    ],
    () => 0
  )
  assert.deepEqual(plan.expected, ['bilibili:BV1:1', 'bilibili:BV2:2'])
  assert.equal(new Set(plan.ordered).size, 2)
  assert.deepEqual([...plan.ordered].sort(), ['bilibili:BV1:1', 'bilibili:BV2:2'])
  assert.ok(!plan.expected.some(id => id.startsWith('entry:')))
})
