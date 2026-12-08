import type {Track} from './track'
import type {LyricCandidate} from './lyrics'
import {bestCandidate, candidateLines} from './lrc'
import {primarySongTitle, recognizeSong, songQueries, songTextIdentity, songTitleIdentity, type SongQuery} from './songIdentity'

export function chooseAutomaticLyrics(track: Track, candidates: LyricCandidate[], query?: SongQuery) {
  const queries = query ? [query] : songQueries(track)
  const usable = candidates.filter(candidate => {
    if (candidate.instrumental) return false
    return (!track.durationSeconds || !candidate.duration || Math.abs(track.durationSeconds - candidate.duration) <= Math.max(15, track.durationSeconds * 0.08)) && candidateLines(candidate).length > 0
  })
  const exact = bestCandidate(
    usable.filter(candidate => queries.some(q => songTitleIdentity(candidate.trackName) === songTitleIdentity(q.title) && (!q.artist || songTextIdentity(candidate.artistName) === songTextIdentity(q.artist)))),
    track.durationSeconds
  )
  if (exact) return exact
  // Extend only with an explicit performer and close duration. Shared
  // recognition removes a known performer suffix without dropping editions.
  const extended = bestCandidate(
    usable.filter(
      candidate =>
        track.durationSeconds > 0 &&
        candidate.duration > 0 &&
        Math.abs(track.durationSeconds - candidate.duration) <= Math.max(8, track.durationSeconds * 0.04) &&
        queries.some(q => {
          if (!q.artist || songTextIdentity(q.artist) !== songTextIdentity(candidate.artistName)) return false
          const identity = (title: string) => recognizeSong({title, artist: q.artist})
          const wanted = identity(q.title),
            actual = identity(candidate.trackName)
          return [...wanted.editions].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join() === [...actual.editions].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join() && wanted.titles.some(t => actual.titles.some(a => songTextIdentity(primarySongTitle(t)) === songTextIdentity(primarySongTitle(a))))
        })
    ),
    track.durationSeconds
  )
  if (extended) return extended
  /*
    Last resort, only when the singer is genuinely unknown.

    The rules above are strict on purpose — a wrong lyric applied silently is worse
    than none — and one of those rules is "the artist must match". That rule is worth
    keeping: when the caption names a singer and the candidate names a different one,
    the candidate is a cover, and applying it would be wrong.

    What used to fail badly is the other case: a title the parser cannot read
    ("【Hi-Res·无损】陈小春《街角的晚风"), or a caption that names no singer at all. There
    the artist is *unknown*, not different, and the strict rules left the user with
    "还没有歌词" and a screen full of perfectly good matches.

    So this branch requires the title to match exactly and requires that we have no
    artist to compare against. A known mismatch still falls through to nothing, which
    is what keeps a cover from being applied silently.
  */
  const noKnownArtist = queries.every(q => !q.artist.trim())
  if (!noKnownArtist) return undefined
  const sameSong = bestCandidate(
    candidates.filter(
      candidate =>
        !candidate.instrumental &&
        candidateLines(candidate).length > 0 &&
        queries.some(q => q.title.trim() && songTitleIdentity(candidate.trackName) === songTitleIdentity(q.title)) &&
        // A very different length means a different recording, a medley, or a
        // compilation; 40 minutes against a 4-minute song is not a timing problem.
        (!track.durationSeconds || !candidate.duration || Math.abs(track.durationSeconds - candidate.duration) <= Math.max(60, track.durationSeconds * 0.5))
    ),
    track.durationSeconds
  )
  return sameSong
}
