/**
 * Player wallpaper settings.
 *
 * A picture, a strength slider, and a way to remove it. The strength is the whole
 * point of the feature being usable: a wallpaper at full opacity puts the lyrics
 * on top of an unpredictable background, so the control exists to let the user
 * trade visibility for presence until it reads.
 *
 * The preview is the same picture at the same strength, so what the slider shows
 * is what the player will look like rather than a stand-in.
 */
import {useRef, useState, type CSSProperties} from 'react'
import {Image as ImageIcon, Trash2} from '../../shared/icons'
import {clampStrength, MAX_STRENGTH, MIN_STRENGTH, readWallpaperFile, useWallpaperStore} from '../../services/playerWallpaper'

export function WallpaperSettings() {
  const wallpaper = useWallpaperStore(state => state.wallpaper)
  const setImage = useWallpaperStore(state => state.setImage)
  const setStrength = useWallpaperStore(state => state.setStrength)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const choose = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    setError('')
    try {
      setImage(await readWallpaperFile(file))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法使用这张图片')
    } finally {
      setBusy(false)
      // Clearing lets the same file be picked again after an error.
      if (input.current) input.current.value = ''
    }
  }

  return (
    <div className="settings-card">
      <div className="settings-icon">
        <ImageIcon />
      </div>
      <div>
        <strong>播放页壁纸</strong>
        <small>{wallpaper.image ? '已设置 · 拖动滑块调整明显程度' : '给播放页换一张背景图'}</small>
      </div>
      <div className="wallpaper-actions">
        <input
          ref={input}
          type="file"
          accept="image/*"
          hidden
          onChange={event => void choose(event.target.files?.[0])}
        />
        <button type="button" disabled={busy} onClick={() => input.current?.click()}>
          <ImageIcon size={14} />
          {busy ? '处理中…' : wallpaper.image ? '更换' : '选择图片'}
        </button>
        {wallpaper.image && (
          <button type="button" className="danger" onClick={() => setImage(null)}>
            <Trash2 size={14} />
            移除
          </button>
        )}
      </div>
      {wallpaper.image && (
        <>
          <span
            className="wallpaper-preview"
            style={{backgroundImage: `url(${wallpaper.image})`}}
            aria-hidden="true"
          />
          <label className="wallpaper-strength">
            <span>淡化</span>
            <input
              type="range"
              min={MIN_STRENGTH}
              max={MAX_STRENGTH}
              step={0.01}
              value={wallpaper.strength}
              aria-label="壁纸明显程度"
              style={{'--range-fill': `${((wallpaper.strength - MIN_STRENGTH) / (MAX_STRENGTH - MIN_STRENGTH)) * 100}%`} as CSSProperties}
              onChange={event => setStrength(clampStrength(Number(event.target.value)))}
            />
            <span>{Math.round(wallpaper.strength * 100)}%</span>
          </label>
          <p className="wallpaper-note">太明显会影响歌词可读性，调到看得清为止。</p>
        </>
      )}
      {error && (
        <p role="alert" className="settings-error">
          {error}
        </p>
      )}
    </div>
  )
}
