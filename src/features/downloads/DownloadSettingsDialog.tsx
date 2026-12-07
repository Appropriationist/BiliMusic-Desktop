/**
 * Download settings, kept to the few that change the result.
 *
 * Not a preferences page for its own sake: folder, format, quality and the
 * skip-existing switch are the four things that decide what a download produces.
 * Everything else about a download belongs on the row.
 */
import {useEffect, useState} from 'react'
import {FolderOpen, X} from '../../shared/icons'
import {chooseDownloadDirectory, getDownloadDirectory} from '../../services/settings'
import {commandErrorMessage} from '../../services/desktopApi'
import {getMediaPreferences, setMediaPreferences} from '../../services/mediaSources'
import {useDownloadBatch} from './downloadBatch'

const FORMATS = [
  {id: 'auto', label: '自动', detail: '优先无损，没有就用最高码率'},
  {id: 'original', label: '原始音轨', detail: 'B 站提供的原始文件'},
  {id: 'flac', label: '转成 FLAC', detail: '有损源转无损，体积变大'}
] as const

const QUALITY = [
  {id: 0, label: '自动 · 最高可用'},
  {id: 30280, label: '192K'},
  {id: 30232, label: '132K'},
  {id: 30216, label: '64K'}
]

export function DownloadSettingsDialog({
  onClose,
  onSaved
}: {
  readonly onClose: () => void
  readonly onSaved: (message: string) => void
}) {
  const [directory, setDirectory] = useState('')
  const [format, setFormat] = useState<'auto' | 'original' | 'flac'>('auto')
  const [audioId, setAudioId] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const batchRunning = useDownloadBatch(state => state.busy)

  useEffect(() => {
    void getDownloadDirectory().then(setDirectory).catch(() => undefined)
    void getMediaPreferences()
      .then(preferences => setAudioId(preferences.audioId ?? 0))
      .catch(() => undefined)
    // The chosen format survives a reload because it is read back from storage.
    try {
      const saved = localStorage.getItem('bilimusic-download-format')
      if (saved === 'auto' || saved === 'original' || saved === 'flac') setFormat(saved)
    } catch {
      /* default */
    }
  }, [])

  const pick = async () => {
    setError('')
    try {
      const chosen = await chooseDownloadDirectory()
      if (chosen) setDirectory(chosen)
    } catch (cause) {
      setError(commandErrorMessage(cause))
    }
  }

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      await setMediaPreferences({audioId})
      localStorage.setItem('bilimusic-download-format', format)
      onSaved('下载设置已保存，从下一首开始生效')
      onClose()
    } catch (cause) {
      setError(commandErrorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="download-settings-backdrop" role="presentation" onMouseDown={event => event.target === event.currentTarget && onClose()}>
      <div className="download-settings" role="dialog" aria-modal="true" aria-labelledby="download-settings-title">
        <header>
          <h2 id="download-settings-title">下载设置</h2>
          <button type="button" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </header>

        <div className="download-settings-row">
          <span>
            <strong>下载位置</strong>
            <small title={directory || undefined}>{directory || '还没有选择'}</small>
          </span>
          <button type="button" className="download-settings-pick" onClick={() => void pick()} disabled={batchRunning}>
            <FolderOpen size={14} />
            更改
          </button>
        </div>

        <div className="download-settings-row column">
          <span>
            <strong>音质</strong>
            <small>只列出这种格式实际可能拿到的档位</small>
          </span>
          <div className="download-settings-options" role="radiogroup" aria-label="下载音质">
            {QUALITY.map(option => (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={audioId === option.id}
                className={audioId === option.id ? 'active' : undefined}
                onClick={() => setAudioId(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="download-settings-row column">
          <span>
            <strong>文件格式</strong>
            <small>转 FLAC 只是换个容器，不会把有损音源变无损</small>
          </span>
          <div className="download-settings-options" role="radiogroup" aria-label="文件格式">
            {FORMATS.map(option => (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={format === option.id}
                className={format === option.id ? 'active' : undefined}
                onClick={() => setFormat(option.id)}
                title={option.detail}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <p role="alert" className="download-settings-error">
            {error}
          </p>
        )}

        <footer>
          <button type="button" className="download-settings-cancel" onClick={onClose}>
            取消
          </button>
          <button type="button" className="download-settings-save" onClick={() => void save()} disabled={busy}>
            {busy ? '保存中…' : '保存'}
          </button>
        </footer>
      </div>
    </div>
  )
}
