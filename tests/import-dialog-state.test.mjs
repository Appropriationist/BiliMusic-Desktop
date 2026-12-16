import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'

const result = await build({entryPoints: ['src/features/library/importDialogState.ts'], bundle: true, write: false, format: 'esm', platform: 'node'})
const {importDialogInitialPage} = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`)

test('opening 导入歌单 starts at the source picker unless an import is still in progress', () => {
  assert.equal(importDialogInitialPage(null), 'sources')
  assert.equal(importDialogInitialPage({state: 'done'}), 'sources')
  assert.equal(importDialogInitialPage({state: 'paused'}), 'progress')
  assert.equal(importDialogInitialPage({state: 'ready'}), 'progress')
  assert.equal(importDialogInitialPage({state: 'matching'}), 'progress')
})
