import type {Track} from '../../domain/track'
import {accountEpoch} from '../../services/accountScope'
import {getStoredLyrics, inDesktopShell, saveStoredLyrics, searchLyrics} from '../../services/desktopApi'
import {usePlayerStore} from '../player/playerStore'
import {useOfflinePlayback} from '../player/offlinePlayback'
import {candidateLines} from '../../domain/lrc'
import {lookupAutomaticLyrics} from './automaticLookup'

export {chooseAutomaticLyrics} from '../../domain/automaticLyrics'
export {lookupAutomaticLyrics} from './automaticLookup'

export function startAutomaticLyrics(options: {retryBaseMs?: number} = {}) {
  if (!inDesktopShell) return
  let active = true
  const retryBaseMs = options.retryBaseMs ?? 4_000
  const attempted = new Map<string, number>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let scheduled = ''
  const keyFor = (track: Track) => `${accountEpoch()}:${JSON.stringify([track.id, track.title, track.artist, track.source?.uploaderName, track.durationSeconds])}`
  const run = async (track: Track, key: string) => {
    const valid = () => {
      const current = usePlayerStore.getState().current
      return active && !useOfflinePlayback.getState().offline && current !== null && keyFor(current) === key
    }
    try {
      if ((await getStoredLyrics(track.id)) || !valid()) return false
      /*
        A source that failed (or answered partially) is not evidence that the
        song has no lyrics, so that outcome is retried. A clean "no match"
        keeps the normal throttle: the song simply has no lyrics upstream.
      */
      const lookup = await lookupAutomaticLyrics(
        track,
        query => searchLyrics(query.title, query.artist || undefined),
        valid
      )
      if (!valid()) return false
      if (!lookup.candidate) return lookup.unavailable
      // Recheck after the network request: a manual selection may have won.
      if ((await getStoredLyrics(track.id)) || !valid()) return false
      const saved = await saveStoredLyrics(track.id, lookup.candidate, candidateLines(lookup.candidate), false)
      if (valid()) window.dispatchEvent(new CustomEvent('bilimusic-lyrics-updated', {detail: saved}))
      return false
    } catch {
      /* Retry a source failure; never interrupt playback or show a dialog. */
      return valid()
    }
  }
  // Bounded retries when a source was unreachable; a clean miss waits for a
  // new play instead of polling.
  const RETRY_LIMIT = 2
  const attempt = (track: Track, key: string, delay: number, retry: number) => {
    clearTimeout(timer)
    timer = setTimeout(async () => {
      attempted.set(key, Date.now())
      if (attempted.size > 100) attempted.delete(attempted.keys().next().value!)
      const shouldRetry = await run(track, key)
      if (!active || !shouldRetry || retry >= RETRY_LIMIT) return
      const current = usePlayerStore.getState()
      if (current.current !== track || current.status !== 'playing') return
      attempt(track, key, retryBaseMs * (retry + 1), retry + 1)
    }, delay)
  }
  const schedule = () => {
    const state = usePlayerStore.getState()
    const key = !useOfflinePlayback.getState().offline && state.current && state.status === 'playing' ? keyFor(state.current) : ''
    if (key === scheduled) return
    scheduled = key
    clearTimeout(timer)
    if (!key || !state.current || Date.now() - (attempted.get(key) || 0) < 120_000) return
    attempt(state.current, key, 600, 0)
  }
  const unsubscribe = usePlayerStore.subscribe(schedule)
  const unsubscribeOffline = useOfflinePlayback.subscribe(schedule)
  schedule()
  return () => {
    active = false
    clearTimeout(timer)
    unsubscribe()
    unsubscribeOffline()
  }
}
