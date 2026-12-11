import type React from 'react'
import {useEffect, useRef} from 'react'
import {invoke} from '@tauri-apps/api/core'
/**
 * The tray panel: what is playing, then what can be done.
 *
 * One surface, opened by a right click. The left click restores the window instead,
 * because that is what a tray icon is pressed for — an earlier split put a
 * now-playing card on the left and the menu on the right, which meant neither
 * gesture behaved the way a tray icon does anywhere else.
 *
 * Putting the now-playing row and the commands in one panel is what makes the
 * menu useful on its own: the transport controls are the reason to open it, and
 * they were on the other button.
 *
 * Everything here is a real action. There is no entry for a feature this build
 * does not ship — a menu is a promise, and a row that does nothing teaches the
 * user to distrust the whole list.
 */
import {
  ArrowUpRight,
  ChevronRight,
  Pause,
  Play,
  Power,
  Repeat2,
  Settings,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume2
} from '../../shared/icons'
import type {Action} from './trayActions'


/** `m:ss`, or `h:mm:ss` past the hour. */
function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (value: number) => (value < 10 ? `0${value}` : String(value))
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}
type NowPlaying = {
  title: string
  artist: string
  coverUrl: string | null
  position: number
  duration: number
  playing: boolean
}

export function TrayMenu({
  nowPlaying,
  onSeek,
  onTransport,
  onOpenApp,
  volume,
  onVolume,
  floatingLyrics,
  onFloatingLyrics,
  playbackMode,
  onPlaybackMode,
  send
}: {
  /** `null` while nothing is loaded; the block is then omitted, not shown empty. */
  readonly nowPlaying: NowPlaying | null
  readonly onSeek: (seconds: number) => void
  readonly onTransport: (action: 'previous' | 'toggle' | 'next') => void
  readonly onOpenApp: () => void
  readonly volume: number
  readonly onVolume: (value: number) => void
  readonly floatingLyrics: boolean
  readonly onFloatingLyrics: () => void
  /** Current mode, so the row says what it is instead of cycling invisibly. */
  readonly playbackMode: string
  readonly onPlaybackMode: () => void
  readonly send: (action: Action) => void
}) {
  const modeLabels: Record<string, string> = {
    order: '顺序播放',
    all: '列表循环',
    one: '单曲循环',
    shuffle: '随机播放'
  }
  const root = useRef<HTMLElement>(null)

  /*
    Tell the window how tall the content is.

    The panel used to have one fixed height, which is only right for one of its two
    states: with nothing playing the now-playing block is gone, so a height sized
    for it leaves empty space under the last row. Measuring and reporting makes the
    window end where the content ends.

    `scrollHeight` rather than `offsetHeight`: the element is inside a scrolling
    container, so its own height is capped by the window while its scroll height is
    what it actually needs.
  */
  useEffect(() => {
    const element = root.current
    if (!element) return
    /*
      Only ever grow within one opening.

      The panel is shown by Rust at a remembered height, then measured here. Two
      things are not final at the first measurement: the cover image (which the
      now-playing block sizes itself around) and the font. Either can arrive a frame
      or two later, and the content then needs more room than the first measurement
      saw. Reporting that is fine, but reporting a *smaller* number afterwards is
      not — the window would shrink below what is already painted and clip the last
      row until the next open.

      So the reported height only increases while the panel is open. It resets when
      the window closes, which is what Rust's remembered height already handles.
    */
    let reported = 0
    const report = () => {
      /*
        Measure the content box, not the element.

        The panel is `height: auto` inside a window that is still its old size for
        the first frame, so `getBoundingClientRect().height` reports the window, not
        the content — the window would then "fit" itself at its current height and
        never shrink, leaving the transparent area below the last row showing the
        desktop. Summing the children's own heights measures what the content
        actually needs regardless of the window.
      */
      let needed = 0
      for (const child of element.children) {
        const style = getComputedStyle(child as Element)
        const margin = parseFloat(style.marginTop) + parseFloat(style.marginBottom)
        needed += (child as HTMLElement).getBoundingClientRect().height + (Number.isFinite(margin) ? margin : 0)
      }
      const style = getComputedStyle(element)
      needed += parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
      needed = Math.ceil(needed)
      /*
        Diagnostic: log what was measured and in what units.

        The panel renders at two different sizes on consecutive opens, and the two
        candidate explanations — a different scale factor, or a different measured
        height — cannot be told apart from a screenshot. `devicePixelRatio` and the
        per-child heights make the difference visible in the console instead of
        guessed at.
      */
      console.info('[tray-fit]', {
        needed,
        reported,
        dpr: window.devicePixelRatio,
        innerHeight: window.innerHeight,
        children: [...element.children].map(child => Math.round((child as HTMLElement).getBoundingClientRect().height))
      })
      if (needed <= reported) return
      reported = needed
      try {
        void invoke('tray_player_fit', {height: needed}).catch(() => undefined)
      } catch {
        /* the command is desktop-only; the web build has no window to resize */
      }
    }
    /*
      Wait for the first paint before measuring, and again once fonts are ready.

      Measuring synchronously in the effect runs before layout has settled: the panel
      reports a height computed from unloaded images and fallback fonts, which is
      exactly the too-short panel of the first open. One animation frame is enough
      for layout, and `fonts.ready` covers the case where the metrics change after
      that.
    */
    const frame = requestAnimationFrame(report)
    void document.fonts?.ready.then(report).catch(() => undefined)
    const observer = new ResizeObserver(report)
    observer.observe(element)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [nowPlaying?.title, nowPlaying?.artist, volume, floatingLyrics, playbackMode])

  return (
    <section className="tray-menu" aria-label="托盘菜单" ref={root}>
      {nowPlaying && (
        <div className="tray-menu-now">
          <button type="button" className="tray-menu-now-track" onClick={onOpenApp} aria-label="打开 BiliMusic">
            <span className="tray-menu-now-art">
              {nowPlaying.coverUrl ? <img src={nowPlaying.coverUrl} alt="" /> : <Sparkles size={16} />}
            </span>
            <span className="tray-menu-now-copy">
              <strong title={nowPlaying.title}>{nowPlaying.title || '未在播放'}</strong>
              <small title={nowPlaying.artist}>{nowPlaying.artist || '未知歌手'}</small>
            </span>
          </button>
          <div className="tray-menu-now-bar">
            <span>{formatClock(nowPlaying.position)}</span>
            <input
              type="range"
              aria-label="播放进度"
              min={0}
              max={Math.max(1, nowPlaying.duration)}
              step={1}
              value={Math.min(nowPlaying.position, Math.max(1, nowPlaying.duration))}
              onChange={event => onSeek(Number(event.target.value))}
              style={
                {
                  '--range-fill': `${nowPlaying.duration > 0 ? Math.min(100, (nowPlaying.position / nowPlaying.duration) * 100) : 0}%`
                } as React.CSSProperties
              }
            />
            <span>{formatClock(nowPlaying.duration)}</span>
          </div>
          <div className="tray-menu-now-transport">
            <button type="button" aria-label="上一首" onClick={() => onTransport('previous')}>
              <SkipBack size={16} fill="currentColor" />
            </button>
            <button type="button" className="tray-menu-now-play" aria-label={nowPlaying.playing ? '暂停' : '播放'} onClick={() => onTransport('toggle')}>
              {nowPlaying.playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
            </button>
            <button type="button" aria-label="下一首" onClick={() => onTransport('next')}>
              <SkipForward size={16} fill="currentColor" />
            </button>
          </div>
        </div>
      )}
      <div className="tray-menu-volume">
        <Volume2 size={16} />
        <input
          type="range"
          aria-label="音量"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          /* The track fills up to the thumb; the CSS reads this percentage. */
          style={{'--range-fill': `${Math.round(volume * 100)}%`} as React.CSSProperties}
          onChange={event => onVolume(Number(event.target.value))}
        />
      </div>
      <div className="tray-menu-list">
        <button type="button" onClick={onPlaybackMode}>
          <Repeat2 size={16} />
          <span>播放模式</span>
          {/* The state is the point: a row that only cycles gives no feedback. */}
          <span className="tray-menu-state">{modeLabels[playbackMode] ?? '顺序播放'}</span>
        </button>
        <button type="button" className={floatingLyrics ? 'active' : undefined} aria-pressed={floatingLyrics} onClick={onFloatingLyrics}>
          <Sparkles size={16} />
          <span>桌面歌词</span>
          <span className="tray-menu-state">{floatingLyrics ? '已开' : '已关'}</span>
        </button>
        <button type="button" onClick={() => send({action: 'settings'})}>
          <Settings size={16} />
          <span>设置</span>
        </button>
      </div>
      <div className="tray-menu-list">
        <button type="button" onClick={() => send({action: 'show'})}>
          <ArrowUpRight size={16} />
          <span>打开 BiliMusic</span>
        </button>
        <button type="button" className="tray-menu-quit" onClick={() => send({action: 'quit'})}>
          <Power size={16} />
          <span>退出应用</span>
        </button>
      </div>
    </section>
  )
}
