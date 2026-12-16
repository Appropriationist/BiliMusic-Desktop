import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {build} from 'esbuild'

let state
const reset = () => {
  state = {searches: 0, details: 0, seeds: [], entries: [], scope: 'scope-1', epoch: 1}
  globalThis.__m = state
}
reset()
globalThis.window = {addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, indexedDB: undefined, Event: class {}}

const out = await build({
  stdin: {
    contents: `export {importPlaylistMetadata, usePlaylistImport} from './src/services/playlistImport'; export {listPlaylistTracks} from './src/services/desktopApi'`,
    resolveDir: process.cwd()
  },
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node',
  external: ['zustand'],
  plugins: [{
    name: 'stubs',
    setup(b) {
      b.onResolve({filter: /^@tauri-apps\/api\/core$/}, () => ({path: 'core', namespace: 'stub'}))
      b.onLoad({filter: /.*/, namespace: 'stub'}, () => ({
        contents: `export const isTauri=()=>true; export class Channel{}
          export const invoke=async (command,args)=>{ const m=globalThis.__m;
            if(command==='playlist_import_scope') return m.scope;
            if(command==='account_session') return 's';
            if(command==='playlist_import_seed'){ m.seeds.push(args); m.entries=args.rows.map((r,i)=>({entryId:'entry:'+i,playlistId:args.playlistId,order:r.order,song:r.song,revision:'r1'})); return {session:'s',entries:m.entries}; }
            if(command==='playlist_import_entries') return {session:'s',entries:m.entries};
            if(command==='playlist_import_order') return m.order;
            if(command==='playlist_tracks') return m.tracks||[];
            return null; };`
      }))
    }
  }]
})
const m = {exports: {}}
new Function('require', 'module', 'exports', out.outputFiles[0].text)(createRequire(import.meta.url), m, m.exports)
const a = m.exports

const source = {sourceId: 'qq:1', title: '晴天', artists: ['周杰伦'], album: '叶惠美', coverUrl: 'https://cover/1.jpg', durationSeconds: 269}
const playlist = {name: '我的歌单', source: 'qq', songs: [source, {...source, sourceId: 'qq:2', title: '七里香', artists: ['周杰伦']}], reportedCount: 2, unavailableCount: 0}

test('importing a playlist stores source metadata immediately without searching Bilibili', async () => {
  reset()
  await a.importPlaylistMetadata(playlist, '自定义名称')
  assert.equal(globalThis.__m.searches, 0)
  assert.equal(globalThis.__m.seeds.length, 1)
  assert.equal(globalThis.__m.seeds[0].name, '自定义名称')
  assert.deepEqual(globalThis.__m.seeds[0].rows.map(r => r.song.title), ['晴天', '七里香'])
  const job = a.usePlaylistImport.getState().job
  assert.equal(job.state, 'done')
  assert.equal(job.rows.length, 2)
  assert.ok(job.rows.every(row => row.entry && row.status === 'pending'))
  assert.match(job.message, /已写入 2 首歌曲/)
})

test('an imported playlist lists unbound rows as placeholders in saved order and shows source metadata', async () => {
  reset()
  globalThis.__m.entries = [
    {entryId: 'entry:2', playlistId: 'import:list', order: 2, song: source, revision: 'r1'},
    {entryId: 'entry:1', playlistId: 'import:list', order: 1, song: {...source, sourceId: 'qq:2', title: '七里香'}, revision: 'r1'}
  ]
  globalThis.__m.tracks = []
  globalThis.__m.order = ['entry:2', 'entry:1']
  const tracks = await a.listPlaylistTracks('import:list')
  assert.deepEqual(tracks.map(t => t.id), ['entry:2', 'entry:1'])
  assert.equal(tracks[0].title, '晴天')
  assert.equal(tracks[0].album, '叶惠美')
  assert.equal(tracks[0].coverUrl, 'https://cover/1.jpg')
  assert.equal(tracks[0].importedEntry.entryId, 'entry:2')
  assert.equal(tracks[0].source.cid, 0)
})
