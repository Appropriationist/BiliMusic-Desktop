import {invoke} from '@tauri-apps/api/core'
import {listen} from '@tauri-apps/api/event'
import {ArrowUpRight, Pause, Play, Power, SkipBack, SkipForward} from '../../shared/icons'
import {useEffect, useState} from 'react'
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
  const [volume, setVolumeState] = useState(0.7)
  const [floatingLyrics, setFloatingLyrics] = useState(false)
  useEffect(() => {
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Esc') send('dismiss')
    }
    window.addEventListener('keydown', dismiss)
    return () => window.removeEventListener('keydown', dismiss)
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
  /*
    One face only.

    Left click opens the app window (Rust calls Action::Show), so nothing selects
    this document into a card layout any more. The panel is the menu, always. Keeping
    a card branch here would leave a second renderer for a size and behaviour that
    nothing chooses — and a second useEffect after a conditional return, which is
    what produced React error #300: hooks must run in the same order on every render.
  */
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
