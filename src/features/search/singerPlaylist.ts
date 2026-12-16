/**
 * Build a playlist out of a singer's catalogue list.
 *
 * Two limits, both because "all of them" is the wrong answer:
 *
 * * **A cap.** A singer with 600 songs would become a 600-track playlist nobody
 *   asked for, and each track costs a Bilibili resolve plus a library write — that
 *   is minutes of work and a playlist that is mostly noise. The cap keeps the
 *   action to "the songs I was looking at", which is what the button sits under.
 * * **Best version only.** Twenty versions of one song have no place in a list
 *   built from search rows. The version page is where a different take is chosen.
 *
 * Progress is reported and the run can be stopped, leaving what was already added.
 */
import {accountQueryKey} from '../../services/queryKeys'
import type {QueryClient} from '@tanstack/react-query'
import {create} from 'zustand'
import type {CatalogSong} from '../../domain/bilibili'
import {accountEpoch} from '../../services/accountScope'
import {
  addTracksToPlaylist,
  createPlaylist,
  getSongVersions,
  getVideoParts,
  saveLibraryTrack
} from '../../services/desktopApi'
import {toTrack} from '../../services/collectionTrack'
import {labelTrackWithSong} from '../../services/trackIdentity'
import {pickVersionPart} from './versionPart'

/** Most songs one click will add. Beyond this the list is not what was on screen. */
const MAX_SONGS = 50

type Progress = {
  /** Name of the playlist being filled. */
  playlist: string
  total: number
  added: number
  skipped: number
  running: boolean
  /** Set once the run ends, for the summary line. */
  finished: boolean
}

type State = {
  progress: Progress | null
  cancelRequested: boolean
  cancel: () => void
}

export const useSingerPlaylist = create<State>(set => ({
  progress: null,
  cancelRequested: false,
  cancel: () => set(state => (state.progress?.running ? {cancelRequested: true} : state))
}))

/**
 * Create a playlist named after the singer and fill it with the best upload of
 * each song in `songs`.
 *
 * `singer` is used for the name; `songs` is whatever page(s) the user has loaded.
 */
export async function buildSingerPlaylist(
  singer: string,
  songs: CatalogSong[],
  client: QueryClient
) {
  const state = useSingerPlaylist.getState()
  if (state.progress?.running || !songs.length) return
  const epoch = accountEpoch()
  // A singer name makes a good playlist name; without one the list is unnamed and
  // the playlist needs a label of its own rather than an empty title.
  const name = singer.trim() || '搜索结果'
  const wanted = songs.slice(0, MAX_SONGS)

  useSingerPlaylist.setState({
    cancelRequested: false,
    progress: {playlist: name, total: wanted.length, added: 0, skipped: 0, running: true, finished: false}
  })

  const bump = (field: 'added' | 'skipped') =>
    useSingerPlaylist.setState(current => {
      if (!current.progress) return current
      return {
        progress: {...current.progress, [field]: current.progress[field] + 1}
      }
    })

  try {
    const playlist = await createPlaylist(name)
    if (epoch !== accountEpoch()) return
    await client.invalidateQueries({queryKey: accountQueryKey('playlists')})

    // Collect ids first, then add in one call: adding one at a time would put the
    // same row through the playlist writer N times.
    const trackIds: string[] = []
    for (const song of wanted) {
      if (epoch !== accountEpoch()) break
      if (useSingerPlaylist.getState().cancelRequested) break
      try {
        const versions = await getSongVersions(song)
        const best = versions.group?.versions[versions.group.best]
        if (!best) {
          bump('skipped')
          continue
        }
        const detail = await getVideoParts(best.bvid)
        const part = pickVersionPart(detail, song)
        if (!part) {
          bump('skipped')
          continue
        }
        /*
          Label with the catalogue's identity before saving.

          A playlist outlives the search that built it: months later the only thing
          that says which song this is, is what got written here. Without this the
          row keeps the video caption, and every later lyric lookup and metadata
          match starts by guessing from "【4K修复】发如雪 周杰伦 纵然青史…".
        */
        const saved = await saveLibraryTrack(labelTrackWithSong(toTrack(detail, part), song))
        if (epoch !== accountEpoch()) break
        trackIds.push(saved.id)
        bump('added')
        // Add in small batches: a partial playlist is useful if the run is
        // stopped, and a single huge call at the end would lose everything.
        if (trackIds.length >= 10) {
          await addTracksToPlaylist(playlist.id, trackIds.splice(0))
          if (epoch !== accountEpoch()) break
        }
      } catch {
        bump('skipped')
      }
    }
    if (trackIds.length && epoch === accountEpoch()) {
      await addTracksToPlaylist(playlist.id, trackIds)
    }
    await client.invalidateQueries({queryKey: accountQueryKey('playlists')})
    await client.invalidateQueries({queryKey: accountQueryKey('library')})
  } finally {
    useSingerPlaylist.setState(current =>
      current.progress ? {progress: {...current.progress, running: false, finished: true}} : current
    )
  }
}
