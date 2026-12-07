/**
 * Put the catalogue's song identity onto a track built from an upload.
 *
 * `toTrack` names a track after the video, because the video is all it knows. A
 * Bilibili title is a caption, not metadata — "【4K修复】发如雪 周杰伦 纵然青史已经成灰"
 * — so anything downstream that needs to know *which song this is* has to guess
 * from it: the lyrics lookup, the metadata matcher, the tray, the playlist import.
 *
 * When an exact search already asked the catalogue, the answer is known. Carrying
 * it costs nothing and removes the guess. The upload's own title is kept in
 * `videoTitle`, so nothing that wants to show "this is the upload you picked"
 * loses it.
 *
 * Kept in one module rather than beside the search view: the playlist builder and
 * the download selection have the same knowledge and need the same treatment, and
 * three copies of this would drift.
 */
import type {Track} from '../domain/track'

/** The catalogue's identity for a song; `artist` may be empty. */
export type SongIdentity = {name: string; artist: string}

export function labelTrackWithSong<T extends Track>(track: T, song: SongIdentity): T {
  if (!song.name || !song.name.trim()) return track
  const name = song.name.trim()
  // Nothing to add when the video title already is the song name: rewriting it
  // would only lose the caption for no gain.
  if (track.title === name && track.artist === (song.artist || track.artist)) return track
  return {
    ...track,
    title: name,
    displayTitle: name,
    artist: song.artist?.trim() || track.artist,
    videoTitle: track.videoTitle || track.title
  }
}
