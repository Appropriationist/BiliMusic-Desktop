/**
 * The downloads page.
 *
 * Laid out as the user described: a category strip, bulk actions, and rows that
 * each carry their own menu. Three deliberate decisions:
 *
 * * **No "下载视频".** This is a music player; a video download has different
 *   bandwidth and a different source path, and offering it would only raise the
 *   question of what it is for.
 * * **One "下载" tab, not "下载歌曲" + "本地歌曲".** A finished download and a
 *   queued one are the same thing at different times, so they share a list and
 *   sort by state. Splitting them is a distinction the user has to learn.
 * * **The folder opens, not copies.** "打开下载目录" asks once whether to keep
 *   doing that, the same way closing the window asks.
 */
import {useQuery, useQueryClient} from '@tanstack/react-query'
import {useMemo, useState} from 'react'
import {invoke} from '@tauri-apps/api/core'
import {isAndroid} from '../../services/platform'
import {
  CheckCircle2,
  CircleAlert,
  Download,
  FolderOpen,
  ListMusic,
  LoaderCircle,
  Pause,
  Play,
  RefreshCw,
  Settings2,
  Trash2,
  X
} from '../../shared/icons'
import {accountQueryKey} from '../../services/queryKeys'
import {commandErrorMessage, inDesktopShell} from '../../services/desktopApi'
import {getDownloadDirectory} from '../../services/settings'
import {usePlayerStore} from '../player/playerStore'
import type {DownloadRecord} from '../../domain/downloads'
import {DownloadsView} from './DownloadsView'
import {useDownloadBatch} from './downloadBatch'
import {canRemoveDownload, useDownloadRemoval} from './DownloadRemoval'
import {chooseDownload} from './downloadRequest'
import {DownloadSettingsDialog} from './DownloadSettingsDialog'
import {confirmOpenFolder} from './downloadFolder'
import {listDownloads} from '../../services/desktopApi'
import './downloads-page.css'

type Filter = 'all' | 'completed' | 'active'

function formatSize(bytes: number): string {
  if (bytes <= 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

export function DownloadsPage({active}: {readonly active: boolean}) {
  const client = useQueryClient()
  const downloads = useQuery({
    queryKey: accountQueryKey('downloads'),
    queryFn: listDownloads,
    networkMode: 'always',
    staleTime: 3_000
  })
  const playFromList = usePlayerStore(state => state.playFromList)
  const status = usePlayerStore(state => state.status)
  const current = usePlayerStore(state => state.current)
  const busy = useDownloadBatch(state => state.busy)
  const paused = useDownloadBatch(state => state.paused)
  const batch = useDownloadBatch(state => state.batch)
  const pause = useDownloadBatch(state => state.pause)
  const resume = useDownloadBatch(state => state.resume)
  const cancel = useDownloadBatch(state => state.cancel)

  const [filter, setFilter] = useState<Filter>('all')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)

  const rows = downloads.data ?? []
  const removal = useDownloadRemoval(rows)

  const completed = useMemo(() => rows.filter(row => row.status === 'completed' && row.track), [rows])
  const activeRows = useMemo(() => rows.filter(row => row.status === 'queued' || row.status === 'downloading'), [rows])
  const failed = useMemo(() => rows.filter(row => row.status === 'failed' || row.status === 'missing'), [rows])
  const visible = useMemo(() => {
    if (filter === 'completed') return completed
    if (filter === 'active') return activeRows
    // Newest first inside each state, so a running queue stays at the top.
    return [...activeRows, ...failed, ...completed]
  }, [filter, completed, activeRows, failed])

  const tracks = completed.flatMap(row => (row.track ? [row.track] : []))
  const totalBytes = rows.reduce((sum, row) => sum + (row.totalBytes || 0), 0)
  const playingDownload = Boolean(current && tracks.some(track => track.id === current.id))

  const categories: {id: Filter; label: string; count: number}[] = [
    {id: 'all', label: '全部', count: rows.length},
    {id: 'completed', label: '已下载', count: completed.length},
    {id: 'active', label: '正在下载', count: activeRows.length}
  ]

  const openFolder = async () => {
    setError('')
    setNotice('')
    try {
      /*
        Android has no desktop file manager command. Its managed audio lives in
        private storage, so the native side opens the system Downloads page
        (or the folder picked in Download settings) instead. Asking the
        desktop "remember my choice?" dialog here is noise and its checkbox is
        meaningless on a phone.
      */
      if (isAndroid) {
        await invoke('download_reveal_directory', {path: ''})
        setNotice('已打开保存位置；也可在下载设置中更换保存文件夹')
        return
      }
      const directory = await getDownloadDirectory()
      if (!directory) {
        setSettingsOpen(true)
        return
      }
      const remembered = await confirmOpenFolder()
      if (!remembered) return
      await invoke('download_reveal_directory', {path: directory})
    } catch (cause) {
      setError(commandErrorMessage(cause))
    }
  }

  const removeAll = () => {
    if (!visible.length) return
    removal.beginBulk()
    removal.selectAll(visible.map(row => row.id))
  }

  return (
    <section className="downloads-page" aria-label="下载">
      <header className="downloads-page-head">
        <div className="downloads-page-title">
          <span className="downloads-page-icon">
            <Download size={19} />
          </span>
          <div>
            <h1>下载</h1>
            <p>
              {completed.length} 首已下载
              {activeRows.length > 0 && ` · ${activeRows.length} 首进行中`}
              {totalBytes > 0 && ` · 占用 ${formatSize(totalBytes)}`}
            </p>
          </div>
        </div>
        <div className="downloads-page-actions">
          <button
            type="button"
            className="downloads-play"
            disabled={!tracks.length}
            onClick={() => {
              if (playingDownload) {
                void usePlayerStore.getState().toggle()
                return
              }
              const first = tracks[0]
              if (first) void playFromList(tracks, first.id, {kind: 'video', title: '下载'})
            }}
          >
            {playingDownload && status === 'playing' ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
            {playingDownload && status === 'playing' ? '暂停' : '播放全部'}
          </button>
          <button type="button" className="downloads-tool" onClick={() => void openFolder()}>
            <FolderOpen size={15} />
            下载目录
          </button>
          <button type="button" className="downloads-tool" onClick={() => setSettingsOpen(true)}>
            <Settings2 size={15} />
            下载设置
          </button>
        </div>
      </header>

      <div className="downloads-page-bar">
        <div className="downloads-tabs" role="tablist" aria-label="下载分类">
          {categories.map(category => (
            <button
              key={category.id}
              type="button"
              role="tab"
              aria-selected={filter === category.id}
              className={filter === category.id ? 'downloads-tab active' : 'downloads-tab'}
              onClick={() => setFilter(category.id)}
            >
              {category.label}
              <span>{category.count}</span>
            </button>
          ))}
        </div>
        <div className="downloads-bulk">
          {busy ? (
            <>
              <span className="downloads-progress" role="status">
                <LoaderCircle size={14} className="spin" />
                {batch ? `${batch.completed}/${batch.total}` : '准备中'}
              </span>
              {/*
                Pause holds the queue between files: the current file finishes, then
                nothing new starts. It is deliberately not an instant halt — cutting
                a transfer in half leaves a partial file with nothing to resume from.

                Cancel is the one that ends the queue. Named for what it does to the
                whole batch rather than "stop", which could be read as stopping the
                current file only.
              */}
              <button type="button" onClick={paused ? resume : pause}>
                {paused ? '继续' : '暂停'}
              </button>
              <button type="button" className="danger" onClick={cancel}>
                取消下载
              </button>
            </>
          ) : (
            <button type="button" onClick={removeAll} disabled={!visible.length}>
              <Trash2 size={14} />
              批量管理
            </button>
          )}
        </div>
      </div>

      {(error || notice) && (
        <p role={error ? 'alert' : 'status'} className={error ? 'downloads-note error' : 'downloads-note'}>
          {error || notice}
        </p>
      )}

      {/*
        The selection toolbar lives with the button that opens it.

        批量管理 starts the selection in this component, so the actions that operate
        on it have to be here too. They were left inside the list, which meant the
        checkboxes appeared with nothing to do with them — the mode opened and the
        page showed no controls.
      */}
      {removal.selecting && (
        <div className="downloads-selection-bar" role="toolbar" aria-label="已选中项的操作">
          {/*
            Select and leave are separate controls, not one button that changes
            meaning.

            "取消全选" used to call the leave action once everything was selected,
            so pressing it dropped you out of selection mode instead of clearing the
            ticks — two different outcomes from one word. 全选/取消全选 now only
            touch the selection; 完成 is the only way out, and it says so.
          */}
          <button
            type="button"
            onClick={() => {
              const removable = visible.filter(row => canRemoveDownload(row)).map(row => row.id)
              if (removal.selectedCount === removable.length && removable.length > 0) removal.selectAll([])
              else removal.selectAll(removable)
            }}
          >
            {removal.selectedCount > 0 && removal.selectedCount === visible.filter(row => canRemoveDownload(row)).length ? '取消全选' : '全选'}
          </button>
          <span className="downloads-selection-count">已选 {removal.selectedCount} 首</span>
          <button
            type="button"
            disabled={!removal.selectedCount}
            onClick={() => {
              const tracks = visible.flatMap(row => (removal.ids.has(row.id) && row.track ? [row.track] : []))
              if (tracks.length) chooseDownload(tracks)
            }}
          >
            <Download size={14} />
            重新下载
          </button>
          <button type="button" className="danger" disabled={!removal.selectedCount} onClick={() => removal.request(visible.filter(row => removal.ids.has(row.id)))}>
            <Trash2 size={14} />
            删除所选
          </button>
          <button type="button" className="downloads-selection-exit" onClick={removal.endBulk}>
            <X size={14} />
            退出多选
          </button>
        </div>
      )}

      <DownloadsView active={active} filter={filter} removal={removal} onNotice={setNotice} onError={setError} />

      {settingsOpen && <DownloadSettingsDialog onClose={() => setSettingsOpen(false)} onSaved={setNotice} />}
      {/*
        A reminder of the rule that decides which copy plays, placed where someone
        looking at their downloads will read it.
      */}
      <p className="downloads-footnote">
        <CheckCircle2 size={13} />
        已下载的歌曲会优先播放本地文件，不会重复走网络
      </p>
    </section>
  )
}
