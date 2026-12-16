import {useOfflinePlayback} from './offlinePlayback'
import {inDesktopShell} from '../../services/desktopApi'
import {accountEpoch} from '../../services/accountScope'
import {isPendingImportTrack} from '../../domain/importedPending'
import type {ImportedEntry} from '../../domain/importedEntry'
import {usePlayerStore} from './playerStore'
import {inFlightImportMatch, prefetchBackoffPending, prefetchImportMatch, prefetchRetryAt, prefetchedImportMatch} from './importMatchPrefetch'
import {installImportedPlaybackResolution} from './importedResolution'

const keyOf = (entry: ImportedEntry) => `${entry.playlistId}\n${entry.entryId}\n${entry.revision}`

/**
 * Background matching while a song plays.
 *
 * Starting from the playing row, every unbound row after it is warmed in
 * order until the end of the queue, one lookup at a time. Only the match
 * result is cached (in memory); nothing is bound or downloaded until the song
 * is played, so the playlist order and any manual replacement stay
 * authoritative. The import request policy paces searches (3s+) and backs off
 * on limits; after a limit the filler waits for the backoff and resumes where
 * it stopped.
 */
export function startImportedBackgroundMatching() {
  if (!inDesktopShell) return () => {}
  const stopResolver = installImportedPlaybackResolution()
  let active = true
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let controller: AbortController | undefined
  const failedKeys = new Set<string>()

  const armRetry = () => {
    if (!active || retryTimer !== undefined) return
    const remaining = prefetchRetryAt() - Date.now()
    // A verification/login pause has no retryAt; do not schedule a timer for
    // hours. Playback, a queue change or an account change re-enters schedule.
    if (remaining <= 0 || remaining > 60 * 60_000) return
    retryTimer = setTimeout(() => {
      retryTimer = undefined
      failedKeys.clear()
      schedule()
    }, remaining + 50)
  }

  const cancel = () => {
    if (controller) {
      controller.abort()
      controller = undefined
    }
  }

  // Transient failures (network hiccups, a single bad response) are retried
  // later in the same session rather than skipped for the whole queue. The
  // delay keeps a persistently failing row from becoming a polling loop.
  const armFailedRetry = () => {
    if (!active || retryTimer !== undefined || !failedKeys.size) return
    retryTimer = setTimeout(() => {
      retryTimer = undefined
      failedKeys.clear()
      schedule()
    }, 30_000)
  }

  const schedule = () => {
    if (!active || controller) return
    const {current, queue, status} = usePlayerStore.getState()
    if (!current || status === 'idle' || status === 'error' || useOfflinePlayback.getState().offline) return
    const index = queue.findIndex(track => track.id === current.id)
    if (index < 0) return
    if (prefetchBackoffPending()) {
      armRetry()
      return
    }
    const next = queue.slice(index + 1).find(track => {
      if (!isPendingImportTrack(track)) return false
      const entry = track.importedEntry
      if (!entry) return false
      if (prefetchedImportMatch(entry) || inFlightImportMatch(entry)) return false
      return !failedKeys.has(keyOf(entry))
    })
    const entry = next?.importedEntry
    if (!entry) {
      armFailedRetry()
      return
    }
    const epoch = accountEpoch()
    const control = new AbortController()
    controller = control
    void prefetchImportMatch(entry, control.signal)
      .then(() => {
        if (controller !== control) return
        controller = undefined
        if (!active || epoch !== accountEpoch()) return
        if (prefetchedImportMatch(entry)) {
          // Either a match or an explicit "nothing suitable" result: move on
          // to the following row.
          schedule()
        } else if (prefetchBackoffPending()) {
          armRetry()
        } else {
          // A transient failure without a cached result. Skip this row for
          // now instead of retrying it in a tight loop; a playback or queue
          // change clears the skip.
          failedKeys.add(keyOf(entry))
          schedule()
        }
      })
      .catch(() => {
        if (controller !== control) return
        controller = undefined
        if (active && epoch === accountEpoch()) {
          if (prefetchBackoffPending()) armRetry()
          else {
            failedKeys.add(keyOf(entry))
            schedule()
          }
        }
      })
  }

  const restart = () => {
    cancel()
    failedKeys.clear()
    schedule()
  }

  const unsubscribe = usePlayerStore.subscribe((state, previous) => {
    if (state.current?.id !== previous.current?.id || state.queue !== previous.queue || state.status !== previous.status) restart()
  })
  const unsubscribeOffline = useOfflinePlayback.subscribe((state, previous) => {
    if (state.offline !== previous.offline) restart()
  })
  const reset = () => {
    if (retryTimer !== undefined) {
      clearTimeout(retryTimer)
      retryTimer = undefined
    }
    failedKeys.clear()
    cancel()
  }
  window.addEventListener('bilimusic-account-changing', reset)
  schedule()
  return () => {
    active = false
    reset()
    window.removeEventListener('bilimusic-account-changing', reset)
    unsubscribe()
    unsubscribeOffline()
    stopResolver()
  }
}
