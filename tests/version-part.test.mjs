import {test} from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
async function module(path) {
  const r = await build({entryPoints: [path], bundle: true, write: false, format: 'esm', platform: 'node'})
  return import(`data:text/javascript;base64,${Buffer.from(r.outputFiles[0].text).toString('base64')}`)
}
const {pickVersionPart} = await module('src/features/search/versionPart.ts')
const detail = (parts, title = '【纯k投屏|自用】「ニコカラX奇怪的MV增加啦！！！」「恭一郎」恋愛サーキュレーション') => ({
  bvid: 'BV1ikEazUExJ', aid: 1, title, coverUrl: '', uploaderName: '清春kiyoharu', uploaderId: 1,
  parts: parts.map(([title, durationSeconds], index) => ({cid: index + 1, page: index + 1, title, durationSeconds, coverUrl: ''}))
})

test('a karaoke upload with off-vocal first plays the on-vocal part for a normal song row', () => {
  const video = detail([['恋愛サーキュレーション(offVocal)', 255], ['恋愛サーキュレーション(onVocal)', 255]])
  assert.equal(pickVersionPart(video, {durationSeconds: 255})?.title, '恋愛サーキュレーション(onVocal)')
})

test('a single-part video keeps its part, including a pure accompaniment upload', () => {
  const video = detail([['恋愛サーキュレーション(offVocal)', 255]], '纯k投屏 恋愛サーキュレーション')
  assert.equal(pickVersionPart(video, {durationSeconds: 255})?.cid, 1)
})

test('duration decides when neither part title names vocals', () => {
  const video = detail([['第一段', 120], ['第二段', 255]])
  assert.equal(pickVersionPart(video, {durationSeconds: 255})?.cid, 2)
})

test('vocal wording in the video title alone does not override the parts', () => {
  const video = detail([['片头', 20], ['正片', 255]], 'on Vocal 现场')
  // No part title says vocal; the nearest duration wins instead of a blind first.
  assert.equal(pickVersionPart(video, {durationSeconds: 255})?.cid, 2)
})

test('an instructional or伴奏 part is never chosen when a song-like part exists', () => {
  const video = detail([['教学', 255], ['原唱', 255]])
  assert.equal(pickVersionPart(video, {durationSeconds: 255})?.title, '原唱')
})

test('a karaoke row that asks for the accompaniment keeps the accompaniment part', () => {
  const video = detail([['恋愛サーキュレーション(offVocal)', 255], ['恋愛サーキュレーション(onVocal)', 255]])
  assert.equal(pickVersionPart(video, {durationSeconds: 255, name: '恋愛サーキュレーション (伴奏)'})?.title, '恋愛サーキュレーション(offVocal)')
})
