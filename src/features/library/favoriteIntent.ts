import {create} from 'zustand'
import type {Track} from '../../domain/track'

export type PendingFavorite = {
  /** The row as the surface sees it right now (richest metadata available). */
  readonly track: Track
  /** The heart control that opened the dialog, if any, for state restoration. */
  readonly pendingKey?: string
  /** Only the desktop TrackActions host shows the dialog; other shells set this false. */
  readonly openDialog?: boolean
}

type State = {
  /** Unliked heart waiting for a destination. Only here when openDialog is not false. */
  pending: PendingFavorite | null
  /** Session confirmation per track id; overrides the (possibly stale) queue flag after a save. */
  liked: Record<string, boolean>
  pendingKeys: Record<string, boolean>
}

/**
 * Shared favorite intent for every shell.
 *
 * An unliked heart never writes before the person picks a destination. The one
 * dialog (FavoriteDestinationDialog) is mounted by the desktop TrackActionsHost
 * and by LargeScreenApp's action host; desktop dock, mini player, lyrics,
 * library rows, phone/tablet dock and car player all call `beginFavorite` and
 * observe `liked` instead of each keeping a private favoriteState copy.
 *
 * A lit heart still toggles off in one click: that is the removal path and its
 * own surfaces (library row / queue menu) already own confirmation dialogs.
 */
export const useFavoriteIntent = create<State>(() => ({pending: null, liked: {}, pendingKeys: {}}))

/**
 * Ask to like a track. Returns true when the caller should perform its own
 * unlike (the heart was already lit), false when the dialog owns the action.
 */
export function beginFavorite(track: Track, pendingKey?: string): boolean {
  const state = useFavoriteIntent.getState()
  const liked = state.liked[track.id] ?? track.liked
  if (state.pending) return true // a dialog is already open: swallow extra presses
  if (liked) {
    if (pendingKey) useFavoriteIntent.setState({pendingKeys: {...state.pendingKeys, [pendingKey]: true}})
    return true
  }
  useFavoriteIntent.setState({
    pending: {track, pendingKey, openDialog: true},
    pendingKeys: pendingKey ? {...state.pendingKeys, [pendingKey]: true} : state.pendingKeys
  })
  return false
}

/** Record a liked state confirmed by the dialog or by a non-dialog path. */
export function confirmLiked(trackId: string, liked: boolean) {
  useFavoriteIntent.setState(state => ({liked: {...state.liked, [trackId]: liked}}))
}

export function clearFavoritePending(pendingKey?: string) {
  useFavoriteIntent.setState(state => {
    const pendingKeys = {...state.pendingKeys}
    if (pendingKey) delete pendingKeys[pendingKey]
    return {pending: null, pendingKeys}
  })
}

export function isFavoriteLiked(track: Track) {
  const state = useFavoriteIntent.getState()
  return state.liked[track.id] ?? track.liked
}

/** Components subscribe here; the fallback is the track's own flag. */
export function useFavoriteLiked(track: Track | null | undefined) {
  const session = useFavoriteIntent(state => (track ? state.liked[track.id] : undefined))
  return session ?? track?.liked ?? false
}
