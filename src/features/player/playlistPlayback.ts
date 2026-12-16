import type {Track} from '../../domain/track'
import {withTrackTitle} from '../../domain/sourceTitle'
import {playbackIntent, usePlayerStore} from './playerStore'

/**
 * Keep the current queue in step with a plain playlist/favorites replacement.
 *
 * The repository rewrite changes the playlist slot from `before` to `nextTrack`;
 * the player holds its own queue snapshot. Without this update a playing or
 * failed row keeps its old BVID/CID and retrying it never reaches the new
 * video. Imported playlists have their own entry-aware refresh.
 *
 * `keepExisting` mirrors the repository choice for a duplicate target:
 * true keeps the target at its original slot and removes the replaced row;
 * otherwise the target takes the replaced row's slot.
 */
export function refreshPlaylistPlayback(before: Track, nextTrack: Track, intent: number, keepExisting?: boolean) {
  const next = withTrackTitle(nextTrack)
  if (before.id === next.id) return
  const state = usePlayerStore.getState()
  const hasQueueSlot = state.queue.some(track => track.id === before.id) || (state.queueBase ?? []).some(track => track.id === before.id)
  const active = state.current?.id === before.id
  if (!hasQueueSlot && !active) return
  const update = (tracks: Track[]) => {
    const present = tracks.some(track => track.id === next.id)
    if (keepExisting && present) {
      // Keep the target where it already sits; only the replaced row leaves.
      return tracks.filter(track => track.id !== before.id)
    }
    if (!tracks.some(track => track.id === before.id)) {
      // The row was already gone (for example, another view rebuilt the queue).
      return present ? tracks : [...tracks, next]
    }
    const result: Track[] = []
    let placed = false
    for (const track of tracks) {
      if (track.id === before.id) {
        if (!placed) {
          result.push(next)
          placed = true
        }
        continue
      }
      if (track.id === next.id) continue
      result.push(track)
    }
    return result
  }
  const queue = update(state.queue), queueBase = update(state.queueBase ?? state.queue)
  const queueOrigins = {...state.queueOrigins}
  if (state.queueOrigins?.[before.id]) {
    if (keepExisting && state.queueOrigins[next.id]) {
      delete queueOrigins[before.id]
    } else {
      queueOrigins[next.id] = state.queueOrigins[before.id]
      delete queueOrigins[before.id]
    }
  }
  const ownsCurrent = active && intent === playbackIntent()
  const restart = ownsCurrent && ['playing', 'buffering', 'resolving', 'error'].includes(state.status)
  usePlayerStore.setState({
    queue,
    queueBase,
    queueOrigins,
    ...(ownsCurrent
      ? {
          current: next,
          progressSeconds: 0,
          durationSeconds: next.durationSeconds,
          error: null,
          ...(state.status === 'error' ? {status: 'paused'} : {})
        }
      : {})
  })
  if (restart) {
    void usePlayerStore.getState().play(next, 0)
  }
}
