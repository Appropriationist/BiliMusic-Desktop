/**
 * A dock-level notice for downloads.
 *
 * The download dialog closes the moment the batch starts, and progress only shows
 * up on the downloads page — so from the search page there is no sign that
 * anything happened. This notice says a download started and, when the batch ends,
 * whether it worked, with a button that opens the downloads page.
 *
 * It carries pause as well as stop. A long queue offers only two choices otherwise:
 * keep going, or throw away the progress. Pausing holds the run between files so
 * nothing is cut in half; the current file finishes first, which the label says.
 */
import {useEffect, useState} from 'react'
import {CheckCircle2, Download, LoaderCircle, Pause, Play, TriangleAlert, X} from '../../shared/icons'
import {useDownloadBatch} from '../downloads/downloadBatch'

const SUCCESS_DISMISS_MS = 6000
const FAILURE_DISMISS_MS = 15000

export function DownloadNotice({onOpenDownloads}: {readonly onOpenDownloads: () => void}) {
  const busy = useDownloadBatch(state => state.busy)
  const batch = useDownloadBatch(state => state.batch)
  const cancelled = useDownloadBatch(state => state.cancelled)
  const paused = useDownloadBatch(state => state.paused)
  const cancel = useDownloadBatch(state => state.cancel)
  const pause = useDownloadBatch(state => state.pause)
  const resume = useDownloadBatch(state => state.resume)
  const [dismissed, setDismissed] = useState(false)

  // A new batch re-arms the notice even if the previous one was dismissed.
  useEffect(() => {
    if (busy) setDismissed(false)
  }, [busy])

  // Auto-dismiss a finished batch, keeping failures on screen longer.
  useEffect(() => {
    if (busy || !batch) return
    const delay = batch.failures.length ? FAILURE_DISMISS_MS : SUCCESS_DISMISS_MS
    const timer = setTimeout(() => setDismissed(true), delay)
    return () => clearTimeout(timer)
  }, [busy, batch])

  if (!batch || dismissed) return null

  const failed = batch.failures.length
  const settled = batch.completed + batch.skipped + failed
  const done = !busy && settled >= batch.total
  const stopped = !busy && cancelled
  const Icon = busy ? LoaderCircle : failed ? TriangleAlert : CheckCircle2
  const state = busy ? 'downloading' : failed ? 'failed' : 'done'

  return (
    <div className={`download-notice ${state}`} role="status" aria-live="polite">
      <Icon size={16} className={busy ? 'spin' : undefined} />
      <span className="download-notice-text">
        {busy ? (
          <>
            正在下载 {settled}/{batch.total}
            {paused && ' · 已暂停'}
            {failed > 0 && ` · 失败 ${failed}`}
          </>
        ) : stopped ? (
          <>
            已停止 · 完成 {batch.completed}/{batch.total}
            {batch.skipped > 0 && ` · 跳过 ${batch.skipped}`}
            {failed > 0 && ` · 失败 ${failed}`}
          </>
        ) : done ? (
          <>
            下载完成 · 成功 {batch.completed}/{batch.total}
            {batch.skipped > 0 && ` · 跳过 ${batch.skipped}`}
            {failed > 0 && ` · 失败 ${failed}`}
          </>
        ) : (
          <>
            下载中断 · 已完成 {batch.completed}/{batch.total}
            {failed > 0 && ` · 失败 ${failed}`}
          </>
        )}
      </span>
      {busy ? (
        <>
          <button
            type="button"
            className="download-notice-open"
            disabled={cancelled}
            title={paused ? '继续下载' : '当前文件下完后停下'}
            onClick={() => (paused ? resume() : pause())}
          >
            {paused ? <Play size={13} /> : <Pause size={13} />}
            {paused ? '继续' : '暂停'}
          </button>
          <button type="button" className="download-notice-open" disabled={cancelled} onClick={cancel}>
            {cancelled ? '停止中…' : '停止'}
          </button>
        </>
      ) : (
        <button type="button" className="download-notice-open" onClick={onOpenDownloads}>
          <Download size={14} />
          查看
        </button>
      )}
      <button type="button" className="download-notice-close" aria-label="关闭下载提示" onClick={() => setDismissed(true)}>
        <X size={14} />
      </button>
    </div>
  )
}
