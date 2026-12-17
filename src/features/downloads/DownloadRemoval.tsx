import {useEffect, useRef, useState} from 'react'
import {useQueryClient} from '@tanstack/react-query'
import {Check, ListChecks, Trash2} from '../../shared/icons'
import type {DownloadRecord} from '../../domain/downloads'
import {accountEpoch} from '../../services/accountScope'
import {commandErrorMessage, removeDownloads} from '../../services/desktopApi'
import {accountKeyAt} from '../../services/queryKeys'
import './download-removal.css'

export const canRetryDownload = (record: DownloadRecord) => record.status === 'failed' || record.status === 'missing'
export const canRemoveDownload = (record: DownloadRecord) => record.status === 'completed' || canRetryDownload(record)
export const downloadTitle = (record: DownloadRecord) => record.track?.displayTitle || record.track?.title || record.targetPath.split(/[\\/]/).pop() || '音乐文件'

export type DownloadRemovalMode = 'delete-files' | 'records-only'
type PendingRemoval = {records: DownloadRecord[]; epoch: number; batch: boolean}

export function useDownloadRemoval(records: DownloadRecord[]) {
  const client = useQueryClient()
  const [selecting, setSelecting] = useState(false)
  const [ids, setIds] = useState<Set<string>>(() => new Set())
  const [pending, setPending] = useState<PendingRemoval>()
  /**
   * Chosen in the dialog. Keeping the choice out of `pending` means a failed
   * batch keeps the same policy for its retry and switching the policy does not
   * restart the in-flight state machine.
   */
  const [mode, setMode] = useState<DownloadRemovalMode>('delete-files')
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState('')
  const [failures, setFailures] = useState<{id: string; message: string}[]>([])
  const inFlight = useRef<PendingRemoval | undefined>(undefined)
  const eligible = records.filter(canRemoveDownload)
  const selected = eligible.filter(record => ids.has(record.id))

  useEffect(() => {
    const reset = () => {
      inFlight.current = undefined
      setSelecting(false)
      setIds(new Set())
      setPending(undefined)
      setMode('delete-files')
      setRemoving(false)
      setError('')
      setFailures([])
    }
    window.addEventListener('bilimusic-account-changing', reset)
    return () => {
      inFlight.current = undefined
      window.removeEventListener('bilimusic-account-changing', reset)
    }
  }, [])

  const request = (items: DownloadRecord[], batch = false) => {
    if (inFlight.current || !items.length) return
    setError('')
    setFailures([])
    // A failed/missing row has no file to delete. Starting on records-only
    // makes the final button say what will actually happen.
    setMode(items.every(record => record.status !== 'completed') ? 'records-only' : 'delete-files')
    setPending({records: items, epoch: accountEpoch(), batch})
  }
  const cancel = () => {
    if (!inFlight.current) setPending(undefined)
  }
  const confirm = async () => {
    if (!pending || pending.epoch !== accountEpoch() || inFlight.current) return
    inFlight.current = pending
    const policy = mode
    setRemoving(true)
    setError('')
    setFailures([])
    const current = () => inFlight.current === pending && accountEpoch() === pending.epoch
    try {
      const result = await removeDownloads(pending.records.map(record => record.id), {deleteFiles: policy === 'delete-files'})
      await client.invalidateQueries({queryKey: accountKeyAt(pending.epoch, 'downloads')})
      if (!current()) return
      if (result.failed.length) {
        const remaining = new Set(result.failed.map(failure => failure.id))
        setPending({...pending, records: pending.records.filter(record => remaining.has(record.id))})
        if (pending.batch) setIds(remaining)
        setFailures(result.failed)
      } else {
        setPending(undefined)
        if (pending.batch) {
          setIds(new Set())
          setSelecting(false)
        }
      }
    } catch (cause) {
      if (current()) setError(commandErrorMessage(cause, '删除下载失败，请重试'))
    } finally {
      if (current()) {
        inFlight.current = undefined
        setRemoving(false)
      }
    }
  }
  return {
    selecting,
    selectedCount: selected.length,
    eligibleCount: eligible.length,
    ids,
    pending,
    mode,
    setMode,
    removing,
    error,
    failures,
    /** Enter or leave bulk mode from outside, e.g. the page's 批量管理 button. */
    beginBulk() {
      if (!inFlight.current) setSelecting(true)
    },
    endBulk() {
      if (!inFlight.current) {
        setSelecting(false)
        setIds(new Set())
      }
    },
    /** Select every removable row currently visible. */
    selectAll(next: string[]) {
      if (inFlight.current) return
      setIds(new Set(next))
    },
    toggle(id: string) {
      if (inFlight.current) return
      setIds(previous => {
        const next = new Set(previous)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })
    },
    toggleAll: () => setIds(new Set(selected.length === eligible.length ? [] : eligible.map(record => record.id))),
    enter: () => setSelecting(true),
    finish: () => {
      setSelecting(false)
      setIds(new Set())
    },
    request,
    requestSelected: () => request(selected, true),
    canClose: () => !inFlight.current,
    cancel,
    confirm,
    /** Label for the dialog's final confirmation button, derived from the selected policy. */
    removalLabel: (policy: DownloadRemovalMode) => (policy === 'delete-files' ? '删除文件' : '删除记录')
  }
}

type Removal = ReturnType<typeof useDownloadRemoval>

export function DownloadSelectionControls({removal}: {readonly removal: Removal}) {
  const modeButton = useRef<HTMLButtonElement>(null)
  const previous = useRef(removal.selecting)
  const {selecting, eligibleCount, selectedCount, removing} = removal
  useEffect(() => {
    if (previous.current !== selecting) modeButton.current?.focus({preventScroll: true})
    previous.current = selecting
  }, [selecting])
  if (!eligibleCount && !selecting) return null
  return (
    <div className="download-selection-controls">
      {selecting && (
        <>
          <button type="button" className="collection-flat-button" onClick={removal.toggleAll} disabled={!eligibleCount || removing}>
            {eligibleCount > 0 && selectedCount === eligibleCount ? '取消全选' : '全选'}
          </button>
          <span role="status">已选 {selectedCount} 项</span>
          <button type="button" className="collection-flat-button action-danger" disabled={!selectedCount || removing} onClick={removal.requestSelected}>
            <Trash2 size={15} aria-hidden="true" />
            删除所选
          </button>
        </>
      )}
      <button ref={modeButton} type="button" className="collection-flat-button" data-focus="download-selection" disabled={removing} onClick={selecting ? removal.finish : removal.enter}>
        {!selecting && <ListChecks size={16} aria-hidden="true" />}
        {selecting ? '完成' : '多选'}
      </button>
    </div>
  )
}

export function DownloadSelectButton({record, removal}: {readonly record: DownloadRecord; readonly removal: Removal}) {
  const checked = removal.ids.has(record.id)
  return (
    <button
      type="button"
      className="download-select-button"
      role="checkbox"
      data-focus={`select-download-${record.id}`}
      aria-label={`选择 ${downloadTitle(record)}`}
      aria-checked={checked}
      disabled={removal.removing}
      onClick={event => {
        event.stopPropagation()
        removal.toggle(record.id)
      }}
    >
      <span className="download-check" aria-hidden="true">
        {checked && <Check size={13} strokeWidth={3} />}
      </span>
    </button>
  )
}

export function DownloadRemovalDetails({removal, keepsExportedFiles}: {readonly removal: Removal; readonly keepsExportedFiles: boolean}) {
  const {pending, error, failures} = removal
  if (!pending) return null
  const single = !pending.batch ? pending.records[0] : undefined
  const completed = pending.records.filter(record => record.status === 'completed')
  const onlyRecord = pending.records.every(record => record.status !== 'completed')
  const count = pending.records.length
  return (
    <>
      {single ? <p className="download-removal-name">{downloadTitle(single)}</p> : <p className="download-removal-name">已选 {count} 项下载</p>}
      {!onlyRecord && <div className="download-removal-options" role="radiogroup" aria-label="选择要删除的内容">
        <label className="download-removal-option" data-checked={removal.mode === 'delete-files' || undefined}>
          <input type="radio" name="download-removal-mode" aria-label="删除文件" checked={removal.mode === 'delete-files'} disabled={removal.removing} onChange={() => removal.setMode('delete-files')} />
          <span>
            <strong>删除文件</strong>
            <small>
              {completed.length
                ? keepsExportedFiles
                  ? '删除应用内下载的歌曲，并清掉下载记录。已导出到手机「下载」的文件会保留。'
                  : '删除已下载的歌曲，并清掉下载记录，腾出磁盘空间。歌单和收藏不受影响。'
                : '没有可删除的歌曲文件；失败或丢失的记录会一并清除。'}
            </small>
          </span>
        </label>
        <label className="download-removal-option" data-checked={removal.mode === 'records-only' || undefined}>
          <input type="radio" name="download-removal-mode" aria-label="删除记录" checked={removal.mode === 'records-only'} disabled={removal.removing} onChange={() => removal.setMode('records-only')} />
          <span>
            <strong>删除记录</strong>
            <small>
              {keepsExportedFiles
                ? '只清掉下载列表里的这项记录。歌曲文件仍保留在应用内，但不再从这里离线播放。'
                : '只清掉下载记录，歌曲文件仍留在下载文件夹，继续占用磁盘空间，需要时再手动删除。'}
            </small>
          </span>
        </label>
      </div>}
      {onlyRecord ? (
        <p className="download-removal-summary">这些项没有可删除的歌曲文件，只会删除下载记录。</p>
      ) : (
        <p className="download-removal-summary">
          {removal.mode === 'delete-files' ? '将删除歌曲文件，无法恢复。' : '将只删除下载记录，歌曲文件不会被删除。'}
        </p>
      )}
      {error && (
        <p role="alert" className="inline-error">
          {error}
        </p>
      )}
      {failures.length > 0 && (
        <div className="download-removal-failures" role="alert">
          <p>{failures.length} 项未能删除，可重试。</p>
          <ul>
            {[...new Set(failures.map(failure => commandErrorMessage(failure.message, '删除下载失败，请重试')))].map(message => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}
