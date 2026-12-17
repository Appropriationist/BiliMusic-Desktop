import {create} from 'zustand'
import type {MouseEvent} from 'react'
import type {Track} from '../../domain/track'
import type {PlaylistSelection} from './playlistSelection'

export type TrackMenuActions = {
  visibilityScope?: string
  openParts?: () => void
  play?: () => void
  playNext?: () => void
  replaceVideo?: () => void
  linkedVideo?: {onRemove: () => void; multipart: boolean}
  editLyrics?: boolean
  /**
   * Remove this one row from the list it was opened in. Injected by the list
   * (history, favorites) because only it knows which removal that means.
   */
  removeTrack?: {label: string; run: () => void; unavailable?: boolean}
  /**
   * Set when this track is already downloaded.
   *
   * The menu offered "下载歌曲" for every Bilibili track, including ones already on
   * disk — in the downloads list itself, on the row that *is* the download. The
   * option does nothing useful there, and offering it makes the menu look like it
   * does not know what it is looking at.
   */
  downloaded?: boolean
}
type Menu = TrackMenuActions & {
  track: Track
  x: number
  y: number
  playlistId?: string
  tracks?: Track[]
  openParts?: () => void
  play?: () => void
  /**
   * When a row is right-clicked while several rows are selected, the menu acts on
   * the whole selection the way a file manager does: the same commands, applied to
   * `selection.length` items, labelled with that count.
   *
   * `track` is still the row that was clicked, because commands that only make
   * sense for one row (edit lyrics, replace video) must stay single-target.
   */
  selection?: Track[]
}
export const useTrackActions = create<{menu: Menu | null; adding: PlaylistSelection | null}>(() => ({menu: null, adding: null}))
export function showTrackMenu(
  event: MouseEvent,
  track: Track,
  playlistId?: string,
  tracks?: Track[],
  actions?: TrackMenuActions,
  /** The rows currently selected, when the click landed inside a multi-selection. */
  selection?: Track[]
) {
  event.preventDefault()
  event.stopPropagation()
  // A single row selected is not a multi-selection: showing "删除 1 首" for one row
  // is the same command under a worse label.
  const grouped = selection && selection.length > 1 ? selection : undefined
  useTrackActions.setState({menu: {track, x: event.clientX, y: event.clientY, playlistId, tracks, selection: grouped, ...actions}})
}
export function chooseTrackPlaylist(tracks: Track[]) {
  if (tracks.length) useTrackActions.setState({menu: null, adding: {items: tracks.map(track => (track.resolveParts ? {kind: 'video', bvid: track.source.bvid, title: track.title} : {kind: 'track', track}))}})
}
export function chooseVideoPlaylist(video: {bvid: string; title: string}) {
  useTrackActions.setState({menu: null, adding: {items: [{kind: 'video', bvid: video.bvid, title: video.title}]}})
}
