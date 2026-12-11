/**
 * The tray panel.
 *
 * One face, one render path, one height. The previous version had two faces (a card
 * and a menu) sharing a window and a remembered height, which is what made the panel
 * open at different sizes depending on which had been used last. There is no card any
 * more — left click opens the app — so this component only has to render the menu and
 * report how tall it is.
 *
 * # Reporting the height
 *
 * The page owns the number; the window asks for it before sizing itself. That is the
 * reverse of the old push design, and it removes the whole class of bugs that came
 * from a value arriving at the wrong moment: no remembered height, no ordering
 * between "measure" and "show", no stale number from a previous open.
 *
 * The report runs after layout (`requestAnimationFrame`), again when fonts are ready,
 * and on every resize of the content. It sends whenever the number *changes*, in
 * either direction, so a shorter menu is never stuck at a taller one's size.
 */
import {invoke} from '@tauri-apps/api/core'
import {listen} from '@tauri-apps/api/event'
import {useEffect, useRef, useState} from 'react'
import {TrayMenu} from './TrayMenu'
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
  const root = useRef<HTMLElement>(null)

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
            // Best effort: the panel renders an empty state until the first frame.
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

  /*
    Report the content height.

    Measured from the children rather than from the panel element: the panel is
    `height: auto` inside a window that is still its old size for the first frame, so
    its own box describes the window, not the content. Summing the rows measures what
    the content needs regardless of what the window currently is.

    `sent` starts at -1 so the first report always goes out, and the comparison is
    equality rather than "greater than": the menu is shorter when nothing is playing,
    and a one-way rule would leave it stuck at the taller size.
  */
  useEffect(() => {
    const element = root.current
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
      void invoke('tray_panel_height', {height: needed}).catch(() => undefined)
    }
    const frame = requestAnimationFrame(report)
    void document.fonts?.ready.then(report).catch(() => undefined)
    const observer = new ResizeObserver(report)
    observer.observe(element)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [snapshot?.title, snapshot?.artist, snapshot?.coverUrl, volume, floatingLyrics, snapshot?.playbackMode])

  const hasTrack = Boolean(snapshot?.id)
  const duration = hasTrack ? Math.max(0, snapshot?.duration ?? 0) : 0
  const elapsed = snapshot?.advancing ? (Math.max(0, now - snapshot.capturedAt) / 1000) * snapshot.rate : 0
  const position = Math.min(duration, Math.max(0, (snapshot?.position ?? 0) + elapsed))
  const seekTo = (seconds: number) => {
    void invoke('tray_player_action', {action: {action: 'seek', seconds}}).catch(() => undefined)
  }

  return (
    <TrayMenu
      root={root}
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
