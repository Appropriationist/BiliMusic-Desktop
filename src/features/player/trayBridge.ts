/**
 * Bridge from the tray panel to the main window's player store.
 *
 * The tray panel is a separate webview and has no player store of its own, so
 * volume and mode changes it requests are emitted here and applied to the only
 * store that owns them. Without this the tray menu would render controls that
 * change nothing — the exact failure mode a menu must not have.
 *
 * Settings and floating-lyrics requests are handled by the app shell, which owns
 * those surfaces; this module only covers playback state.
 */
import {listen} from '@tauri-apps/api/event'
import {usePlayerStore} from './playerStore'

/** The order the tray's "switch playback mode" row walks. */
const modeOrder = ['order', 'all', 'one', 'shuffle'] as const

export function installTrayBridge(): () => void {
  const stops: (() => void)[] = []
  let active = true
  const track = (promise: Promise<() => void>) => {
    void promise.then(
      stop => {
        if (active) stops.push(stop)
        else stop()
      },
      () => undefined
    )
  }
  track(
    listen<number>('tray-set-volume', ({payload}) => {
      const value = Number(payload)
      if (Number.isFinite(value)) usePlayerStore.getState().setVolume(Math.min(1, Math.max(0, value)))
    })
  )
  track(
    listen<number>('tray-seek', ({payload}) => {
      const value = Number(payload)
      if (Number.isFinite(value) && value >= 0) usePlayerStore.getState().seek(value)
    })
  )
  track(
    listen('tray-cycle-playback-mode', () => {
      const state = usePlayerStore.getState()
      // Advance from what the menu currently shows, so pressing the row twice
      // moves two steps rather than toggling between two of them.
      const current = state.shuffled
        ? 'shuffle'
        : state.repeatMode === 'one'
          ? 'one'
          : state.repeatMode === 'all'
            ? 'all'
            : 'order'
      const next = modeOrder[(modeOrder.indexOf(current) + 1) % modeOrder.length]
      state.setPlaybackMode(next)
    })
  )
  /*
    Transport, routed through the player store directly.

    The panel's buttons used to go through `desktop_media::emit_action`, which is
    the same path as the OS media keys. That path is only wired up by
    `connectMediaSession`, which the main window installs — so with the panel open
    on top of a backgrounded window, next/previous did nothing, and the visible
    symptom was the current track restarting (the only entry in a one-track
    queue). Listening here removes that dependency.
  */
  track(
    listen('tray-transport', ({payload}) => {
      const state = usePlayerStore.getState()
      if (payload === 'next') void state.next()
      else if (payload === 'previous') void state.previous()
      else if (payload === 'toggle') void state.toggle()
    })
  )
  return () => {
    active = false
    for (const stop of stops) stop()
    stops.length = 0
  }
}
