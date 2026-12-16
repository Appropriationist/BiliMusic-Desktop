import {test} from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
const result = await build({entryPoints: ['src/services/musicMatchRanking.ts'], bundle: true, write: false, platform: 'node', format: 'esm'})
const {rankLyricCandidates, rankCatalogCandidates} = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`)
const lyric = (provider, title = 'Lemon', artist = '米津玄師', duration = 255) => ({provider, id: 1, trackName: title, artistName: artist, duration, syncedLyrics: '[00:00]a'})
test('同等命中时优先网易云和QQ，明显弱匹配不能压过精确结果', () => {
  const items = [lyric('lrclib'), lyric('netease', 'Lemonade'), lyric('qq')]
  assert.deepEqual(
    rankLyricCandidates(items, 'Lemon', '米津玄師').map(x => x.provider),
    ['qq', 'lrclib', 'netease']
  )
  assert.equal(rankLyricCandidates([lyric('netease', 'Lemon', '翻唱者'), lyric('lrclib')], 'Lemon', '米津玄師')[0].provider, 'lrclib')
})
test('歌词时长接近优先于来源偏好', () => {
  const items = [lyric('netease', 'Lemon', '米津玄師', 180), lyric('lrclib')]
  assert.equal(rankLyricCandidates(items, 'Lemon', '米津玄師', 255)[0].provider, 'lrclib')
})
test('歌手正确而歌名只差一个字，排在歌名正确但歌手不同的结果前面', () => {
  // 真实搜索结果缓存：搜索「敕勒川 吴梦雪」时，野孩子《敕勒川》在
  // 吴梦雪《敕勒歌》（歌名差一个字、歌手完全一致、时长 318 秒）之前。
  const items = [
    lyric('netease', '敕勒川', '野孩子', 314),
    lyric('qq', '敕勒歌', '吴梦雪', 318)
  ]
  assert.equal(rankLyricCandidates(items, '敕勒川', '吴梦雪', 313)[0].artistName, '吴梦雪')
  // 歌名和歌手都相同的精确结果仍然最靠前（同为 QQ/网易云时按来源偏好排序）。
  const exact = lyric('netease', '敕勒歌', '吴梦雪', 318)
  const ranked = rankLyricCandidates([...items, exact], '敕勒歌', '吴梦雪', 318)
  assert.equal(ranked[0].trackName, '敕勒歌')
  assert.equal(ranked[0].artistName, '吴梦雪')
  assert.ok(ranked.findIndex(item => item === exact) < ranked.findIndex(item => item.artistName === '野孩子'))
})
test('封面同等匹配优先国内来源，不修改原始列表', () => {
  const items = [
    {source: 'iTunes', trackId: '1', trackName: '晴天', artistName: '周杰伦', artworkUrl: 'https://example/1'},
    {source: 'QQ 音乐', trackId: '2', trackName: '晴天', artistName: '周杰伦', artworkUrl: 'https://example/2'},
    {source: '网易云音乐', trackId: '3', trackName: '晴天 现场翻唱', artistName: '其他歌手', artworkUrl: 'https://example/3'}
  ]
  assert.deepEqual(
    rankCatalogCandidates(items, '晴天', '周杰伦').map(x => x.trackId),
    ['2', '1', '3']
  )
  assert.equal(items[0].trackId, '1')
})
