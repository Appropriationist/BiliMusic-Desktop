import type {Track} from '../../domain/track'
import type {LyricCandidate} from '../../domain/lyrics'
import {candidateLines} from '../../domain/lrc'
import {chooseAutomaticLyrics} from '../../domain/automaticLyrics'
import {songQueries, songTextIdentity, songTitleIdentity, type SongQuery} from '../../domain/songIdentity'

export type AutomaticLyricLookup = {
  candidate?: LyricCandidate
  /** A source failed or answered partially; the miss is not proof of "no lyrics". */
  unavailable: boolean
}

/**
 * Try every orientation the caption supports and take the first accepted match.
 *
 * The player's runtime lookup and the lyrics page used to trail different paths:
 * the runtime walked all of `songQueries`, the page asked only the first one.
 * When a caption is ambiguous ("歌手 - 歌名" and "歌名 - 歌手" both exist) that
 * difference decided whether lyrics appeared at all. Both callers now share this
 * order and the same acceptance rule (`chooseAutomaticLyrics`).
 *
 * Search failures do not end the walk: the next orientation may still answer.
 * If *every* query failed the first error is rethrown, so callers that show
 * errors keep doing so; a mix of successes and failures is a normal partial
 * lookup and reported through `unavailable`.
 */
export async function lookupAutomaticLyrics(
  track: Track,
  search: (query: SongQuery) => Promise<{candidates: LyricCandidate[]; warning?: string}>,
  valid: () => boolean = () => true,
  preferred?: SongQuery
): Promise<AutomaticLyricLookup> {
  const queries = songQueries(track)
  if (preferred && preferred.title.trim()) {
    /* A remembered manual query is tried first (the lyrics page prefill), then
       the parser's orientations — never in place of them. */
    const first = {title: preferred.title.trim(), artist: preferred.artist.trim()}
    const identity = (value: SongQuery) => `${songTitleIdentity(value.title)}|${songTextIdentity(value.artist)}`
    const rest = queries.filter(query => identity(query) !== identity(first))
    queries.splice(0, queries.length, first, ...rest)
  }
  let unavailable = false,
    successes = 0,
    firstError: Error | undefined
  for (const query of queries) {
    if (!query.title || !valid()) break
    try {
      const result = await search(query)
      if (!valid()) break
      successes++
      if (result.warning) unavailable = true
      const candidate = chooseAutomaticLyrics(track, result.candidates, query)
      if (candidate && candidateLines(candidate).length) return {candidate, unavailable: false}
    } catch (error) {
      if (!valid()) break
      unavailable = true
      firstError ??= error instanceof Error ? error : new Error(String(error))
    }
  }
  if (!successes && firstError !== undefined) throw firstError
  return {unavailable}
}
