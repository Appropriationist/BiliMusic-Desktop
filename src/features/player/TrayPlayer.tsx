import {invoke} from '@tauri-apps/api/core'
import {listen} from '@tauri-apps/api/event'
import {ArrowUpRight, Pause, Play, Power, SkipBack, SkipForward} from '../../shared/icons'
import {useEffect, useRef, useState} from 'react'
import {Artwork} from '../../shared/Artwork'
import {formatDuration} from '../../shared/time'
import {TrayMenu} from './TrayMenu'
import type {CSSProperties} from 'react'
import type {Action as TrayAction, TrayMode} from './trayActions'
import '../../styles/tray-player.css'
import '../../styles/tray-menu.css'

type Snapshot = {
  id: string | null
  title: string
  artist: string
  coverUrl: string | null
  duration: number
  position: number
  playing: boolean
  advancing: boolean
  rate: number
  capturedAt: number
  theme: string
  playbackMode: string
}

type Action = 'dismiss' | 'show' | 'quit' | 'previous' | 'toggle' | 'next'

const send = (action: Action) => {
  void invoke('tray_player_action', {action: {action}}).catch(() => undefined)
}

export function TrayPlayer() {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [now, setNow] = useState(Date.now)
  const [mode, setMode] = useState<TrayMode>('card')
  const [volume, setVolumeState] = useState(0.7)
  const [floatingLyrics, setFloatingLyrics] = useState(false)
  useEffect(() => {
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Esc') send('dismiss')
    }
    window.addEventListener('keydown', dismiss)
    return () => window.removeEventListener('keydown', dismiss)
  }, [])
  // Which face to draw. Read once on mount so the first paint is right; the
  // event covers switches while the panel stays open.
  useEffect(() => {
    let active = true
    void invoke<TrayMode>('tray_player_mode')
      .then(value => {
        if (active) setMode(value === 'menu' ? 'menu' : 'card')
      })
      .catch(() => undefined)
    const subscription = listen<TrayMode>('tray-player-mode', ({payload}) => {
      if (active) setMode(payload === 'menu' ? 'menu' : 'card')
    })
    return () => {
      active = false
      void subscription.then(stop => stop(), () => undefined)
    }
  }, [])
  useEffect(() => {
    let active = true
    const receive = (frame: Snapshot) => {
      if (!active) return
      setSnapshot(previous => (previous && previous.capturedAt > frame.capturedAt ? previous : frame))
      setNow(Date.now())
    }
    const subscription = listen<Snapshot>('tray-player-state', ({payload}) => receive(payload))
    void subscription
      .catch(() => undefined)
      .then(() => {
        if (!active) return
        void (async () => {
          try {
            receive(await invoke<Snapshot>('tray_player_snapshot'))
          } catch {
            // The tray snapshot is best-effort.
          }
        })()
      })
    return () => {
      active = false
      void subscription.then(
        stop => stop(),
        () => undefined
      )
    }
  }, [])
  useEffect(() => {
    if (snapshot?.theme === 'light' || snapshot?.theme === 'dark') {
      document.documentElement.dataset.theme = snapshot.theme
    }
  }, [snapshot?.theme])
  useEffect(() => {
    if (!snapshot?.advancing) return
    const tick = window.setInterval(() => {
      if (!document.hidden) setNow(Date.now())
    }, 500)
    return () => window.clearInterval(tick)
  }, [snapshot?.advancing])

  const hasTrack = Boolean(snapshot?.id)
  const duration = hasTrack ? Math.max(0, snapshot?.duration ?? 0) : 0
  const elapsed = snapshot?.advancing ? (Math.max(0, now - snapshot.capturedAt) / 1000) * snapshot.rate : 0
  const position = Math.min(duration, Math.max(0, (snapshot?.position ?? 0) + elapsed))
  const play = snapshot?.playing ? '暂停' : '播放'
  const seekTo = (seconds: number) => {
    void invoke('tray_player_action', {action: {action: 'seek', seconds}}).catch(() => undefined)
  }
  if (mode === 'menu') {
    return (
      <TrayMenu
        nowPlaying={
          hasTrack
            ? {
                title: snapshot?.title ?? '',
                artist: snapshot?.artist ?? '',
                coverUrl: snapshot?.coverUrl ?? null,
                position,
                duration,
                playing: Boolean(snapshot?.playing)
              }
            : null
        }
        onSeek={seekTo}
        onTransport={action => {
          void invoke('tray_player_action', {action: {action}}).catch(() => undefined)
        }}
        onOpenApp={() => {
          void invoke('tray_player_action', {action: {action: 'show'}}).catch(() => undefined)
        }}
        volume={volume}
        onVolume={value => {
          setVolumeState(value)
          void invoke('tray_player_action', {action: {action: 'volume', value}}).catch(() => undefined)
        }}
        playbackMode={snapshot?.playbackMode ?? 'order'}
        floatingLyrics={floatingLyrics}
        onFloatingLyrics={() => {
          setFloatingLyrics(value => !value)
          void invoke('tray_player_action', {action: {action: 'floatingLyrics'}}).catch(() => undefined)
        }}
        onPlaybackMode={() => {
          void invoke('tray_player_action', {action: {action: 'playbackMode'}}).catch(() => undefined)
        }}
        send={action => {
          void invoke('tray_player_action', {action}).catch(() => undefined)
        }}
      />
    )
  }
  /*
    The card measures itself too.

    Only the menu ever reported a height. The card was shown at whatever size the
    menu had left behind, and because it was `height: 100%` it silently filled that
    wrong size — no error, just a panel that opened at a different height depending
    on which face had been used last.

    Same contract as `TrayMenu`: sum the rows, add the padding, report when the number
    changes. Both faces are now content-sized, so one rule applies to both.
  */
  useEffect(() => {
    // Reached only in card mode: the menu returned above.
    const element = cardRoot.current
    if (!element) return
    let sent = -1
    const report = () => {
      let needed = 0
      for (const child of element.children) {
        const style = getComputedStyle(child as Element)
        const margin = parseFloat(style.marginTop) + parseFloat(style.marginBottom)
        needed += (child as HTMLElement).getBoundingClientRect().height + (Number.isFinite(margin) ? margin : 0)
      }
      const style = getComputedStyle(element)
      needed += parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
      needed = Math.ceil(needed)
      if (needed === sent) return
      sent = needed
      try {
        void invoke('tray_player_fit', {height: needed}).catch(() => undefined)
      } catch {
        /* desktop-only */
      }
    }
    const frame = requestAnimationFrame(report)
    void document.fonts?.ready.then(report).catch(() => undefined)
    const observer = new ResizeObserver(report)
    observer.observe(element)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [mode, snapshot?.title, snapshot?.artist, snapshot?.coverUrl])
  const cardRoot = useRef<HTMLElement>(null)
  return (
    <section className="tray-player" aria-label="状态栏播放器" ref={cardRoot}>
      {/*
        The artwork and title open the app. Clicking what is playing to jump to it
        is the expectation a player sets everywhere else, and the panel has no
        other obvious way in besides the two action rows at the bottom.
      */}
      <button type="button" className="tray-player-track" onClick={() => send('show')} aria-label="打开 BiliMusic">
        <Artwork className="tray-player-artwork" src={snapshot?.coverUrl ?? undefined} />
        <span className="tray-player-info">
          <strong title={snapshot?.title || undefined}>{snapshot?.title || '未在播放'}</strong>
          {hasTrack && <span title={snapshot?.artist}>{snapshot?.artist}</span>}
        </span>
      </button>
      <div className="tray-player-time">
        <span>{formatDuration(position, duration >= 3600)}</span>
        {/*
          A range input, not <progress>. The panel is a player surface; a bar that
          cannot be dragged is a picture of progress, not a control. `progress`
          was read-only, which is why dragging did nothing.
        */}
        <input
          type="range"
          aria-label="播放进度"
          min={0}
          max={Math.max(1, duration)}
          step={1}
          value={Math.min(position, Math.max(1, duration))}
          disabled={!hasTrack}
          style={{'--range-fill': `${duration > 0 ? Math.min(100, (position / duration) * 100) : 0}%`} as CSSProperties}
          onChange={event => seekTo(Number(event.target.value))}
        />
        <span>{formatDuration(duration)}</span>
      </div>
      <div className="tray-player-controls">
        <button type="button" aria-label="上一首" title="上一首" disabled={!hasTrack} onClick={() => send('previous')}>
          <SkipBack size={17} fill="currentColor" />
        </button>
        <button type="button" className="tray-player-toggle" aria-label={play} title={play} disabled={!hasTrack} onClick={() => send('toggle')}>
          {snapshot?.playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
        </button>
        <button type="button" aria-label="下一首" title="下一首" disabled={!hasTrack} onClick={() => send('next')}>
          <SkipForward size={17} fill="currentColor" />
        </button>
      </div>
      <div className="tray-player-actions">
        <button type="button" onClick={() => send('show')}>
          <ArrowUpRight size={14} />
          打开 BiliMusic
        </button>
        <button type="button" onClick={() => send('quit')}>
          <Power size={14} />
          退出应用
        </button>
      </div>
    </section>
  )
}
