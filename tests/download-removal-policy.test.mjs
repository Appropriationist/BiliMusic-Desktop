import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {build} from 'esbuild'

const require = createRequire(import.meta.url)
const {
  outputFiles: [output]
} = await build({
  stdin: {contents: `export { DownloadRemovalDetails } from './src/features/downloads/DownloadRemoval'`, resolveDir: process.cwd()},
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node',
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', 'react-dom/server'],
  loader: {'.css': 'empty'},
  plugins: [
    {
      name: 'download-removal-fixtures',
      setup(builder) {
        const stubs = {
          icons: `export const Check='check', ListChecks='list-checks', Trash2='trash'`,
          desktopApi: `export const commandErrorMessage=error=>String(error)
          export const removeDownloads=async()=>({failed:[]})`,
          accountScope: 'export const accountEpoch=()=>0',
          queryKeys: 'export const accountKeyAt=()=>[]',
          reactQuery: 'export const useQueryClient=()=>({invalidateQueries:async()=>{}})'
        }
        builder.onResolve({filter: /\/shared\/icons$/}, () => ({path: 'icons', namespace: 'fixture'}))
        builder.onResolve({filter: /\/(desktopApi|accountScope|queryKeys)$/}, args => ({path: args.path.split('/').at(-1), namespace: 'fixture'}))
        builder.onResolve({filter: /^@tanstack\/react-query$/}, () => ({path: 'reactQuery', namespace: 'fixture'}))
        builder.onLoad({filter: /.*/, namespace: 'fixture'}, args => ({contents: stubs[args.path], loader: 'js'}))
      }
    }
  ]
})
const mod = {exports: {}}
new Function('require', 'module', 'exports', output.text)(require, mod, mod.exports)
const {DownloadRemovalDetails} = mod.exports

const record = (id, status) => ({
  id,
  status,
  targetPath: `/music/${id}.m4a`,
  track: {title: `歌曲 ${id}`},
  receivedBytes: 1,
  totalBytes: 1
})

function view(records, mode, keepsExportedFiles = true) {
  const removal = {
    pending: {records, epoch: 0, batch: records.length > 1},
    mode,
    setMode() {},
    removing: false,
    error: '',
    failures: []
  }
  return renderToStaticMarkup(createElement(DownloadRemovalDetails, {removal, keepsExportedFiles}))
}

test('completed downloads offer both deletion policies and explain what remains on disk', () => {
  const html = view([record('song', 'completed')], 'delete-files')
  assert.ok(html.includes('删除文件'))
  assert.ok(html.includes('删除记录'))
  assert.ok(!html.includes('离线副本'))
  assert.ok(!html.includes('仅移除记录'))
  assert.match(html, /type="radio"/)
  assert.match(html, /已导出到手机「下载」的文件会保留/)
  assert.match(html, /将删除歌曲文件，无法恢复。/)
  const recordsOnly = view([record('song', 'completed')], 'records-only')
  assert.match(recordsOnly, /将只删除下载记录，歌曲文件不会被删除。/)
})

test('a desktop delete or a record-only choice names the files directory as kept', () => {
  const desktop = view([record('song', 'completed')], 'records-only', false)
  assert.match(desktop, /文件仍留在下载文件夹/)
  assert.match(desktop, /只清掉下载记录/)
})

test('failed and missing rows show one record-only outcome instead of a fake file choice', () => {
  const html = view([record('failed', 'failed'), record('missing', 'missing')], 'delete-files')
  assert.equal(html.includes('type="radio"'), false)
  assert.equal(html.includes('删除文件'), false)
  assert.match(html, /这些项没有可删除的歌曲文件，只会删除下载记录。/)
})
