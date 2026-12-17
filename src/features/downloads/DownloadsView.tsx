import {useListRows} from '../../shared/useListRows'
import {useListDataDuringNavigation, useListReveal} from '../../shared/useListMotion'
import {ListSkeleton} from '../../shared/ListSkeleton'
import {accountQueryKey} from '../../services/queryKeys'
import {DiagnosticsViewer} from '../settings/DiagnosticsSettings'
import {chooseDownload} from './downloadRequest'
import {invoke} from '@tauri-apps/api/core'
import {isIOS, isAndroid} from '../../services/platform'
import {useDownloadBatch} from './downloadBatch'
import {useQuery} from '@tanstack/react-query'
import {CheckCircle2, Download, FolderOutput, LoaderCircle, Play, RotateCcw, Share, Trash2, TriangleAlert} from '../../shared/icons'
import {useEffect, useMemo, useRef, useState} from 'react'
import type {KeyboardEvent as ReactKeyboardEvent} from 'react'
import {commandErrorMessage, listDownloads} from '../../services/desktopApi'
import type {DownloadRecord} from '../../domain/downloads'
import {usePlayerStore} from '../player/playerStore'
import {TrackMenuButton} from '../library/TrackMenuButton'
import {CollectionDialog} from '../../shared/CollectionDialog'
import {showTrackMenu} from '../library/trackActionStore'
import {canRemoveDownload, canRetryDownload, DownloadRemovalDetails, DownloadSelectButton, DownloadSelectionControls, downloadTitle, useDownloadRemoval} from './DownloadRemoval'

const statusName: Record<DownloadRecord['status'], string> = {
  completed: '已下载',
  failed: '下载失败',
  missing: '文件已丢失',
  queued: '等待下载',
  downloading: '下载中'
}

export function DownloadsView({active = true, filter = 'all', removal, onNotice, onError}: {active?: boolean; filter?: 'all' | 'completed' | 'active'; removal?: ReturnType<typeof useDownloadRemoval>; onNotice?: (message: string) => void; onError?: (message: string) => void} = {}) {
  const {batch, busy, cancelled, cancel} = useDownloadBatch()
  const [error, setError] = useState('')
  const [exporting, setExporting] = useState(false)
  const [notice, setNotice] = useState('')
  const [diagnostics, setDiagnostics] = useState(false)
  const [retrying, setRetrying] = useState<string | null>(null)
  const downloads = useQuery({
    queryKey: accountQueryKey('downloads'),
    queryFn: listDownloads,
    networkMode: 'always',
    refetchOnMount: 'always',
    refetchOnWindowFocus: active ? 'always' : false,
    refetchInterval: query => (busy || query.state.data?.some(item => item.status === 'queued' || item.status === 'downloading') ? 1000 : false)
  })
  const wasActive = useRef(active)
  const refetchDownloads = downloads.refetch
  useEffect(() => {
    const opened = active && !wasActive.current
    wasActive.current = active
    if (opened) void refetchDownloads({cancelRefetch: false})
  }, [active, refetchDownloads])
  /*
    The category is part of the list's identity.

    `useListDataDuringNavigation` holds the previous rows while a new query loads,
    and it decides "same list" by its scope. A constant scope meant switching from
    全部 to 已下载 was treated as the same list, so the held rows were shown and the
    tabs appeared to do nothing. Including the filter makes each category its own
    list, and the reveal animation still runs on genuine navigation.
  */
  const allRows = useListDataDuringNavigation(downloads.data, `downloads:${filter}`)
  /*
    The page owns the category strip, so the filter arrives here as a prop rather
    than being duplicated as local state. Splitting by state is the only split
    that matters: a queued file and a finished one are the same download seen at
    different times.
  */
  const rows = allRows
    ? filter === 'completed'
      ? allRows.filter(row => row.status === 'completed')
      : filter === 'active'
        ? allRows.filter(row => row.status === 'queued' || row.status === 'downloading')
        : allRows
    : allRows
  /*
    The page's removal state when it has one.

    The page renders the category strip and the bulk button above this list, so it
    has to be the same object the rows read — two independent `useDownloadRemoval`
    calls meant 批量管理 toggled one while the rows answered to the other, and the
    button looked broken. The hook still runs here when no state is passed, so the
    component works standalone.
  */
  const ownRemoval = useDownloadRemoval(downloads.data || [])
  const removalState = removal ?? ownRemoval
  const loading = downloads.isLoading || Boolean(downloads.data && !rows)
  const list = useRef<HTMLDivElement>(null)
  const rendered = useListRows(rows || [], `downloads:${filter}`, {active, manualFallback: true})
  useListReveal(list, loading, Boolean(rows?.length), active)
  const playableTracks = useMemo(() => (rows || []).flatMap(row => (row.status === 'completed' && row.track ? [row.track] : [])), [rows])
  const act = async (item: DownloadRecord) => {
    const track = item.track
    if (!track) {
      setError('歌曲信息未加载，请稍后重试')
      return
    }
    setRetrying(item.id)
    setError('')
    try {
      if (item.status === 'completed') await usePlayerStore.getState().playFromList(playableTracks, track.id)
      else chooseDownload([track], item.status === 'missing' ? undefined : item.targetPath.replace(/[\\/][^\\/]+$/, ''))
    } catch (cause) {
      setError(commandErrorMessage(cause))
    } finally {
      setRetrying(null)
    }
  }
  const exportFile = (item: DownloadRecord) => {
    setError('')
    setNotice('')
    setExporting(true)
    void invoke('mobile_export_download', {downloadId: item.id})
      .then(() => {
        if (isAndroid) setNotice('已保存到下载目录，可在系统文件管理器中查看')
      })
      .catch(cause => setError(commandErrorMessage(cause)))
      .finally(() => setExporting(false))
  }
  return (
    <section className="downloads-view library-tab-content">
      {/*
        No selection controls here.

        The page owns bulk mode: it has the category strip and one 批量管理 button,
        and it holds the removal state the rows read. A second control inside the
        list kept its own state, so pressing 批量管理 on the page changed nothing —
        the rows were answering to a different object.
      */}
      {batch && (
        <div className="batch-message" role="status">
          {/*
            Status only. The page above owns the queue's controls, so a second
            cancel button here duplicated it and gave two places to press for one
            action.
          */}
          {busy ? (cancelled ? '正在停止' : '批量下载中') : cancelled ? '已取消' : '批量下载完成'} · 成功 {batch.completed} / {batch.total} · 跳过 {batch.skipped} · 失败 {batch.failures.length}
          {!!batch.failures.length && (
            <details>
              <summary>查看失败原因</summary>
              {batch.failures.map((failure, index) => (
                <p key={index}>{failure}</p>
              ))}
              <button type="button" className="collection-flat-button" onClick={() => setDiagnostics(true)}>
                下载诊断
              </button>
            </details>
          )}
        </div>
      )}
      {notice && (
        <p className="batch-message" role="status">
          {notice}
        </p>
      )}
      {error && <p className="inline-error">{error}</p>}
      {downloads.isError ? (
        <div className="download-empty">{commandErrorMessage(downloads.error)}</div>
      ) : loading ? (
        <ListSkeleton label="正在读取下载" />
      ) : rows?.length ? (
        <div className="download-list" ref={list}>
          {rendered.rows.map(item => {
            const track = item.track
            const title = downloadTitle(item)
            const completed = item.status === 'completed'
            const canRemove = canRemoveDownload(item)
            const retryable = canRetryDownload(item)
            const status = retryable ? commandErrorMessage(item.errorMessage, statusName[item.status]) : statusName[item.status]
            const detail = downloadFormat(item.targetPath) + ' · ' + formatBytes(item.receivedBytes) + (item.totalBytes ? ' / ' + formatBytes(item.totalBytes) : '')
            const selecting = removalState.selecting && canRemove
            // The row only becomes an interactive checkbox in selection mode, so its
            // ARIA role and handlers are supplied conditionally as a props object.
            const selectionProps = selecting
              ? {
                  role: 'checkbox' as const,
                  'aria-checked': removalState.ids.has(item.id),
                  tabIndex: 0,
                  onKeyDown: (event: ReactKeyboardEvent) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      removalState.toggle(item.id)
                    }
                  }
                }
              : {}
            return (
              <article
                className="download-row"
                key={item.id}
                data-download-selected={(selecting && removalState.ids.has(item.id)) || undefined}
                {...selectionProps}
                onClickCapture={event => {
                  /*
                    One tap selects the row. The checkbox and the old action
                    buttons stay outside this path: without this guard a tap on
                    a button toggled the selection and ran the button as well.
                  */
                  if (!selecting || event.target === event.currentTarget) return
                  if ((event.target as Element).closest('button, input, label, a, [role="button"]')) return
                  removalState.toggle(item.id)
                }}
                onContextMenu={
                  removalState.selecting
                    ? undefined
                    : event => {
                        /*
                          `downloaded` for completed rows only: a queued or failed
                          one is not on disk yet, so "下载歌曲" is still meaningful
                          there.
                        */
                        if (track)
                          showTrackMenu(event, track, undefined, playableTracks, {
                            downloaded: completed,
                            removeTrack: canRemove ? {label: '删除下载…', run: () => removalState.request([item])} : undefined
                          })
                      }
                }
              >
                <span className={'download-state ' + item.status}>{completed ? <CheckCircle2 /> : retryable ? <TriangleAlert /> : <LoaderCircle className="spin" />}</span>
                <div className="download-copy">
                  <strong title={title}>{title}</strong>
                  <small title={retryable ? status : item.targetPath}>{retryable ? status + ' · ' + detail : detail + ' · ' + status}</small>
                  {item.totalBytes && item.status === 'downloading' ? <progress aria-label="下载进度" max={item.totalBytes} value={item.receivedBytes} /> : null}
                </div>
                <div className="row-actions">
                  {removalState.selecting ? (
                    canRemove && <DownloadSelectButton record={item} removal={removalState} />
                  ) : (
                    <>
                      {canRemove && (
                        <button type="button" className="icon-action" disabled={Boolean(retrying)} aria-label={completed ? '播放下载的歌曲' : '重新下载'} onClick={() => void act(item)}>
                          {completed ? <Play size={17} /> : <RotateCcw size={17} />}
                        </button>
                      )}
                      {(isIOS || isAndroid) && completed && (
                        <button type="button" className="icon-action" disabled={exporting} aria-label={isAndroid ? '导出到下载目录' : '分享或导出歌曲'} onClick={() => exportFile(item)}>
                          {isAndroid ? <FolderOutput size={17} /> : <Share size={17} />}
                        </button>
                      )}
                      {canRemove && (
                        <button type="button" className="icon-action" aria-label="删除下载" title="删除下载" disabled={Boolean(retrying) || removalState.removing} onClick={() => removalState.request([item])}>
                          <Trash2 size={17} />
                        </button>
                      )}
                      {track && <TrackMenuButton track={track} tracks={playableTracks} actions={{downloaded: completed, removeTrack: canRemove ? {label: '删除下载…', run: () => removalState.request([item])} : undefined}} />}
                    </>
                  )}
                </div>
              </article>
            )
          })}
          {rendered.manualMore ? (
            <div ref={rendered.tail}>
              <button type="button" className="collection-flat-button" onClick={rendered.manualMore}>
                加载更多
              </button>
            </div>
          ) : (
            rendered.more && <div ref={rendered.tail} className="list-render-tail" aria-hidden="true" />
          )}
        </div>
      ) : (
        <div className="download-empty">
          {/* Decorative only: the phone WebView lifts a bare large SVG as a draggable image otherwise. */}
          <span className="download-empty-art" aria-hidden="true">
            <Download />
          </span>
          <h3>还没有下载</h3>
          <p>在音乐库或搜索结果中点击歌曲旁的下载按钮，文件会保存到这里。</p>
        </div>
      )}
      {diagnostics && <DiagnosticsViewer initialArea="download" onClose={() => setDiagnostics(false)} />}
      {removalState.pending && (
        <CollectionDialog title="删除下载" onClose={removalState.cancel} canClose={removalState.canClose} className="download-removal-dialog">
          <DownloadRemovalDetails removal={removalState} keepsExportedFiles={isAndroid} />
          <footer className="download-removal-actions">
            <button type="button" className="collection-flat-button" disabled={removalState.removing} onClick={removalState.cancel}>
              取消
            </button>
            <button
              type="button"
              className={removalState.mode === 'delete-files' ? 'collection-primary action-danger-solid' : 'collection-primary'}
              disabled={removalState.removing}
              onClick={() => void removalState.confirm()}
            >
              {removalState.removing ? '正在处理…' : removalState.removalLabel(removalState.mode)}
            </button>
          </footer>
        </CollectionDialog>
      )}
    </section>
  )
}
const formatBytes = (bytes: number) => (bytes < 1024 * 1024 ? (bytes / 1024).toFixed(0) + ' KB' : (bytes / 1024 / 1024).toFixed(1) + ' MB')

const downloadFormat = (path: string) => ({m4a: 'M4A', flac: 'FLAC', aac: 'AAC', mp3: 'MP3', wav: 'WAV'})[path.split('.').pop()?.toLowerCase() || ''] || '音频'
