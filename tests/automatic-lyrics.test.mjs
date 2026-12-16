import {test} from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {createRequire} from 'node:module'

const compiled = await build({
  stdin: {contents: "export * from './src/features/lyrics/automaticLyrics'; export { firstSongQuery, songQueries } from './src/domain/songIdentity'", resolveDir: process.cwd()},
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node',
  plugins: [
    {
      name: 'lyrics-boundary',
      setup(builder) {
        builder.onResolve({filter: /services\/desktopApi$/}, () => ({path: 'api', namespace: 'mock'}))
        builder.onResolve({filter: /player\/playerStore$/}, () => ({path: 'store', namespace: 'mock'}))
        builder.onLoad({filter: /.*/, namespace: 'mock'}, ({path}) => ({
          contents:
            path === 'api'
              ? `
      export const inDesktopShell = true;
      export const getStoredLyrics = async () => ++globalThis.autoTest.reads > 1 && !globalThis.autoTest.allowSave ? { selectedManually: true } : null;
      export const searchLyrics = async (title, artist) => {
        globalThis.autoTest.queries?.push({title,artist});
        if (globalThis.autoTest.failFirst && globalThis.autoTest.queries.length === 1) throw new Error('temporary failure');
        if (globalThis.autoTest.failTimes && globalThis.autoTest.queries.length <= globalThis.autoTest.failTimes) throw new Error('temporary failure');
        if (globalThis.autoTest.empty) return { candidates: [], warning: globalThis.autoTest.warning };
        return { candidates: [globalThis.autoTest.candidate] };
      };
      export const saveStoredLyrics = async () => { globalThis.autoTest.writes++; return { saved: true }; };
    `
              : `export const usePlayerStore = { getState: () => globalThis.autoTest.state, subscribe: () => () => {} };`
        }))
      }
    }
  ]
})
const module = {exports: {}}
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports)
const {firstSongQuery, chooseAutomaticLyrics, startAutomaticLyrics} = module.exports
const track = {id: 'test', title: '001.田馥甄-小幸运', durationSeconds: 260}
const candidate = {provider: 'lrclib', id: 1, trackName: '小幸运', artistName: '田馥甄', duration: 260, syncedLyrics: '[00:01.00]test'}

test('automatic lyrics clean Bilibili part titles and reject unrelated songs, artists and versions', () => {
  assert.deepEqual(firstSongQuery(track), {title: '小幸运', artist: '田馥甄'})
  assert.equal(chooseAutomaticLyrics(track, [candidate]), candidate)
  for (const patch of [{trackName: '其他歌曲'}, {artistName: '其他歌手'}, {instrumental: true}]) {
    assert.equal(chooseAutomaticLyrics(track, [{...candidate, ...patch}]), undefined)
  }
})

test('similarly matched automatic lyrics prefer QQ, then NetEase, regardless of response order', () => {
  const qq = {...candidate, provider: 'qq', duration: 262}
  const netease = {...candidate, provider: 'netease', duration: 260, translatedLyrics: '[00:01.00]translation', romanizedLyrics: '[00:01.00]romanization'}
  const other = {...candidate, duration: 261}
  for (const results of [
    [qq, netease, other],
    [qq, other, netease],
    [netease, qq, other],
    [netease, other, qq],
    [other, qq, netease],
    [other, netease, qq]
  ]) {
    const original = [...results]
    assert.equal(chooseAutomaticLyrics(track, results), qq)
    assert.deepEqual(results, original)
    assert.equal(
      chooseAutomaticLyrics(
        track,
        results.filter(item => item !== qq)
      ),
      netease
    )
  }
  assert.equal(chooseAutomaticLyrics(track, [other]), other)
})

test('source preference cannot override a clearly better match or timed lyrics', () => {
  const netease = {...candidate, provider: 'netease'}
  const qq = {...candidate, provider: 'qq'}
  assert.equal(chooseAutomaticLyrics(track, [netease, {...qq, duration: 263}]).provider, 'qq')
  assert.equal(chooseAutomaticLyrics(track, [netease, {...qq, duration: 264}]), netease)
  assert.equal(chooseAutomaticLyrics(track, [netease, {...candidate, duration: 263}, {...qq, duration: 266}]), netease)
  assert.equal(chooseAutomaticLyrics(track, [netease, {...qq, syncedLyrics: undefined, plainLyrics: 'plain lyrics'}]), netease)
  const longTrack = {...track, durationSeconds: 2000}
  const longNetease = {...netease, duration: 2061}
  assert.equal(chooseAutomaticLyrics(longTrack, [longNetease, {...qq, duration: 2065}]), longNetease)
  assert.equal(chooseAutomaticLyrics(longTrack, [{...qq, duration: 2000, syncedLyrics: undefined, plainLyrics: 'plain lyrics'}, longNetease]), longNetease)
  for (const patch of [{trackName: '其他歌曲'}, {artistName: '其他歌手'}, {trackName: '小幸运 (Live)'}, {syncedLyrics: '[00:01.00]'}]) {
    assert.equal(chooseAutomaticLyrics(track, [{...qq, ...patch}, netease]), netease)
  }
})

test('a manual selection made during automatic lookup is preserved', async () => {
  globalThis.autoTest = {state: {current: track, status: 'playing'}, candidate, reads: 0, writes: 0}
  const stop = startAutomaticLyrics()
  try {
    await new Promise(resolve => setTimeout(resolve, 700))
    assert.equal(autoTest.reads, 2)
    assert.equal(autoTest.writes, 0)
  } finally {
    stop()
  }
})

test('noisy video captions match the extracted song and singer, not the uploader', () => {
  for (const [title, uploader, song, singer] of [
    ['在百万豪装录音棚听王菲《红豆》', 'JLRS-LeoFM', '红豆', '王菲'],
    ['【私藏馆】孙燕姿 《遇见》 爆火神曲！祝大家节日快乐', '音乐私藏馆', '遇见', '孙燕姿']
  ]) {
    const video = {...track, title, artist: uploader, source: {uploaderName: uploader}}
    const correct = {...candidate, trackName: song, artistName: singer}
    const wrongSinger = {...correct, artistName: '其他歌手'}
    assert.equal(chooseAutomaticLyrics(video, [wrongSinger, correct]), correct)
    assert.equal(chooseAutomaticLyrics(video, [wrongSinger]), undefined)
    assert.ok(chooseAutomaticLyrics(video, [{...correct, duration: 600}]))
    assert.ok(chooseAutomaticLyrics(video, [{...correct, trackName: song + ' (Live)'}]))
  }
})

test('version and medley boundaries survive title extraction', () => {
  const original = {...candidate, trackName: '红豆', artistName: '王菲'}
  const live = {...original, trackName: '红豆 (Live)'}
  const video = {...track, title: '王菲《红豆》（现场版）'}
  assert.ok(chooseAutomaticLyrics(video, [original]))
  assert.equal(chooseAutomaticLyrics(video, [original, live]), live)
  assert.equal(chooseAutomaticLyrics({...video, title: '王菲《红豆》《流年》连唱'}, [original]), undefined)
  assert.equal(chooseAutomaticLyrics({...video, title: '王菲《红豆》'}, [{...original, syncedLyrics: '[00:01.00]', plainLyrics: ''}]), undefined)
})

async function automaticLookup(video, found, extra = {}) {
  globalThis.autoTest = {state: {current: video, status: 'playing'}, candidate: found, reads: 0, writes: 0, queries: [], allowSave: true, ...extra}
  const previousWindow = globalThis.window
  globalThis.window = {dispatchEvent() {}}
  const stop = startAutomaticLyrics()
  try {
    await new Promise(resolve => setTimeout(resolve, 700))
    return globalThis.autoTest
  } finally {
    stop()
    globalThis.window = previousWindow
  }
}

test('automatic lookup searches the extracted metadata and saves once', async () => {
  const result = await automaticLookup({...track, title: '在百万豪装录音棚听王菲《红豆》', artist: 'JLRS-LeoFM', source: {uploaderName: 'JLRS-LeoFM'}}, {...candidate, trackName: '红豆', artistName: '王菲'})
  assert.deepEqual(result.queries, [{title: '红豆', artist: '王菲'}])
  assert.equal(result.writes, 1)
})

test('one failed orientation can try the other without accepting unrelated metadata', async () => {
  const result = await automaticLookup({...track, title: '田馥甄 - 小幸运'}, candidate, {failFirst: true})
  assert.deepEqual(result.queries, [
    {title: '田馥甄', artist: '小幸运'},
    {title: '小幸运', artist: '田馥甄'}
  ])
  assert.equal(result.writes, 1)
})

test('shared edition aliases improve recognition without relaxing automatic lyric identity', () => {
  for (const edition of ['Live', 'Cover', 'Remastered', 'Acoustic', 'Remix', 'Sped Up', 'Slowed', 'Orchestral']) {
    const video = {...track, title: `王菲《红豆》 (${edition})`}
    const correct = {...candidate, trackName: `红豆 (${edition})`, artistName: '王菲'}
    assert.equal(chooseAutomaticLyrics(video, [{...correct, trackName: '红豆'}, correct]), correct)
    assert.ok(chooseAutomaticLyrics({...video, title: '王菲《红豆》'}, [correct]))
    assert.equal(chooseAutomaticLyrics(video, [{...correct, artistName: '其他歌手'}]), undefined)
    assert.ok(chooseAutomaticLyrics(video, [{...correct, duration: 600}]))
  }
  const video = {...track, title: '王菲《红豆 (Live)》翻唱'}
  const both = {...candidate, trackName: '红豆 (Live) (Cover)', artistName: '王菲'}
  assert.equal(chooseAutomaticLyrics(video, [{...both, trackName: '红豆 (Live)'}, both]), both)
})

test('performer edition alias improves recall without accepting another recording', () => {
  const wanted = {...track, title: '再遇见 (苏打绿版)', artist: '苏打绿', durationSeconds: 277}
  const good = {...candidate, trackName: '再遇见', artistName: '苏打绿', duration: 277}
  assert.equal(chooseAutomaticLyrics(wanted, [good]), good)
  for (const bad of [{artistName: '另一个歌手'}]) {
    assert.equal(chooseAutomaticLyrics(wanted, [{...good, ...bad}]), undefined)
  }
})

test('concatenated song-singer titles keep the performer out of the caption', () => {
  // The real caption that showed "还没有歌词": "如果有来生-谭维维  你给我一个人唱歌".
  const video = {id: 'BV1FN411H7Sh', title: '【4K Hi-Res】如果有来生-谭维维  你给我一个人唱歌', artist: '谭维维', durationSeconds: 248}
  assert.deepEqual(module.exports.songQueries(video), [{title: '如果有来生', artist: '谭维维'}])
  const real = {provider: 'netease', id: 293948, trackName: '如果有来生', artistName: '谭维维', duration: 247.267, syncedLyrics: '[00:16.83]以前人们在四月开始收获'}
  assert.equal(chooseAutomaticLyrics(video, [real]).id, 293948)
  // Without catalog metadata both orientations are still offered for search,
  // and the extra caption never becomes part of the artist.
  const anonymous = {...video, artist: ''}
  assert.deepEqual(module.exports.songQueries(anonymous), [
    {title: '如果有来生', artist: '谭维维'},
    {title: '谭维维', artist: '如果有来生'}
  ])
  assert.equal(chooseAutomaticLyrics(anonymous, [real]).id, 293948)
  // Live information on the performer side survives the split.
  const live = {...video, title: '【4K】如果有来生-谭维维（现场版）  你给我一个人唱歌'}
  assert.deepEqual(module.exports.songQueries(live), [{title: '如果有来生 (Live)', artist: '谭维维'}])
  // Latin double spaces are part of a title, not a caption.
  assert.deepEqual(module.exports.songQueries({title: 'Hello  Goodbye-王菲', artist: '王菲'}), [{title: 'Hello  Goodbye', artist: '王菲'}])
})

test('a temporarily unreachable lyric source is retried without waiting for another play', async () => {
  globalThis.autoTest = {
    state: {current: {...track, title: '田馥甄 - 小幸运'}, status: 'playing'},
    candidate,
    reads: 0,
    writes: 0,
    queries: [],
    allowSave: true,
    empty: true,
    failTimes: 1
  }
  const previousWindow = globalThis.window
  globalThis.window = {dispatchEvent() {}}
  const stop = startAutomaticLyrics({retryBaseMs: 30})
  try {
    await new Promise(resolve => setTimeout(resolve, 1_200))
    // Both orientations fail once; the bounded retry runs the same lookups again.
    assert.equal(autoTest.queries.length, 4)
  } finally {
    stop()
    globalThis.window = previousWindow
  }
})

test('a clean empty result keeps the search throttle', async () => {
  globalThis.autoTest = {
    state: {current: {...track, title: '田馥甄 - 小幸运'}, status: 'playing'},
    candidate,
    reads: 0,
    writes: 0,
    queries: [],
    allowSave: true,
    empty: true
  }
  const previousWindow = globalThis.window
  globalThis.window = {dispatchEvent() {}}
  const stop = startAutomaticLyrics({retryBaseMs: 30})
  try {
    await new Promise(resolve => setTimeout(resolve, 1_200))
    assert.equal(autoTest.queries.length, 2)
  } finally {
    stop()
    globalThis.window = previousWindow
  }
})

test('shared automatic lookup walks every orientation and reports partial sources', async () => {
  const {lookupAutomaticLyrics} = module.exports
  // The caption in the report, with the artist field empty: the old parser
  // produced {"谭维维 你给我一个人唱歌", "如果有来生"} and rejected the exact match.
  const video = {id: 'BV1FN411H7Sh', title: '【4K Hi-Res】如果有来生-谭维维  你给我一个人唱歌', artist: '', durationSeconds: 248}
  const captured = [
    {provider: 'netease', id: 25703004, trackName: '如果有来生', artistName: '谭维维', duration: 247.267, syncedLyrics: '[00:16.83]以前人们在四月开始收获'},
    {provider: 'netease', id: 31877627, trackName: '如果有来生(Live)', artistName: '谭维维', duration: 263.662, syncedLyrics: '[00:16.83]以前人们在四月开始收获'}
  ]
  const asked = []
  const found = await lookupAutomaticLyrics(video, async query => {
    asked.push(query)
    return {candidates: captured}
  })
  assert.deepEqual(asked, [{title: '如果有来生', artist: '谭维维'}])
  assert.equal(found.candidate.id, 25703004)
  assert.equal(found.unavailable, false)

  // A failing first orientation falls through to the second; the miss is
  // flagged so the runtime can retry instead of treating it as "no lyrics".
  const ambiguous = {...track, title: '谭维维 - 小幸运'}
  const retried = []
  const second = await lookupAutomaticLyrics(
    ambiguous,
    async query => {
      retried.push(query)
      if (retried.length === 1) throw new Error('source down')
      return {candidates: [], warning: 'QQ 暂不可用'}
    }
  )
  assert.deepEqual(retried, [
    {title: '谭维维', artist: '小幸运'},
    {title: '小幸运', artist: '谭维维'}
  ])
  assert.equal(second.candidate, undefined)
  assert.equal(second.unavailable, true)

  await assert.rejects(() => lookupAutomaticLyrics(ambiguous, async () => { throw new Error('offline') }), /offline/)

  // A remembered manual query is asked first, and the parser's orientations
  // still follow when it misses.
  const preferredOrder = []
  await lookupAutomaticLyrics(
    video,
    async query => {
      preferredOrder.push(query)
      return {candidates: []}
    },
    undefined,
    {title: '谭维维 你给我一个人唱歌', artist: '如果有来生'}
  )
  assert.deepEqual(preferredOrder, [
    {title: '谭维维 你给我一个人唱歌', artist: '如果有来生'},
    {title: '如果有来生', artist: '谭维维'},
    {title: '谭维维', artist: '如果有来生'}
  ])
})

test('same singer, one-character title difference and matching duration can be applied automatically', () => {
  // 视频标题写《敕勒川》，QQ 音乐将其登记为《敕勒歌》；歌手和时长一致。
  // 修复前：歌名不一致永远进不了自动匹配，用户只能手动点。
  const video = {id: 'probe', title: '推荐歌曲——吴梦雪版《敕勒川》——古诗里的生活依旧存在。', artist: '吴梦雪', durationSeconds: 313}
  const correct = {provider: 'qq', id: 333976648, trackName: '敕勒歌', artistName: '吴梦雪', albumName: '敕勒歌', duration: 318, instrumental: false, syncedLyrics: '[00:01.00]敕勒川，阴山下'}
  const wrongSinger = {...correct, artistName: '野孩子', trackName: '敕勒川', duration: 314}
  const picked = chooseAutomaticLyrics(video, [wrongSinger, correct])
  assert.equal(picked?.id, 333976648)
  // 歌手不一致时不自动采用。
  assert.equal(chooseAutomaticLyrics(video, [wrongSinger]), undefined)
  // 时长明显不符时不自动采用，列表里仍保留供手动选择。
  assert.equal(chooseAutomaticLyrics(video, [{...correct, duration: 180}]), undefined)
  // 歌名差两个字以上（超过「一个字」的限度）不自动采用。
  assert.equal(chooseAutomaticLyrics(video, [{...correct, trackName: '敕勒歌谣'}, {...correct, trackName: '敕勒山河'}]), undefined)
  // 两个字的歌名不能走这条路径。
  const short = {...track, title: '吴梦雪《芒种》', durationSeconds: 250}
  assert.equal(chooseAutomaticLyrics(short, [{...correct, trackName: '芒草', duration: 250}]), undefined)
})
