import type {Track} from './track'
import type {LyricCandidate} from './lyrics'
import {bestCandidate, candidateLines} from './lrc'
import {primarySongTitle, recognizeSong, songQueries, songTextIdentity, songTitleIdentity, songTokenSimilarity, type SongQuery} from './songIdentity'

/**
 * How confidently a lyric belongs to a track.
 *
 * Ordered from most to least certain. The automatic pick takes the first tier that
 * produces anything, so a better match always wins over a worse one — the tiers are
 * not alternatives to weigh against each other, they are a ladder.
 */
export type LyricTier =
  /** Title, artist and duration all line up: this is the recording. */
  | 'exact'
  /** Title and artist line up; the duration is a little off (a live cut, a different master). */
  | 'artist'
  /** Singer and duration agree and the title is nearly identical — one different character, such as 敕勒川/敕勒歌. */
  | 'near'
  /** The title lines up; the artist is unclear, so the title carries the match. */
  | 'title'
  /** Nothing is clean — take the closest title among the remaining candidates. */
  | 'closest'

export type LyricChoice = {candidate: LyricCandidate; tier: LyricTier}

/** A duration within this fraction of the song counts as the same recording. */
const EXACT_DURATION = 0.08
/** Beyond this, a candidate is a different recording rather than a loose match. */
const LOOSE_DURATION = 0.5
/** Beyond this multiple of the song's length, it is a collection, not a performance. */
const COMPILATION_RATIO = 10

/**
 * Pick the best lyric for a track, by tiers.
 *
 * The user's own wording, which this follows:
 *
 *   1. title, artist and duration all match
 *   2. title and artist match, duration is off
 *   3. title matches, artist is unclear
 *   4. nothing is clean — take the closest
 *
 * The reason for a ladder rather than one score: the signals are not
 * interchangeable. A title match is evidence of the song; an artist match is
 * evidence of the performance. Multiplying them into one number lets a very good
 * title compensate for a wrong artist, which is exactly the mistake that applies a
 * cover's lyrics to the original. Asking the questions in order cannot make that
 * mistake, because a wrong artist is checked before the title is allowed to win.
 *
 * Each tier is tried in full before the next is considered, so a weaker match never
 * displaces a stronger one that exists.
 */
export function chooseAutomaticLyrics(track: Track, candidates: LyricCandidate[], query?: SongQuery): LyricCandidate | undefined {
  return chooseLyricTier(track, candidates, query)?.candidate
}

/** The same choice, with the tier that produced it — used by tests and diagnostics. */
export function chooseLyricTier(track: Track, candidates: LyricCandidate[], query?: SongQuery): LyricChoice | undefined {
  const queries = query ? [query] : songQueries(track)
  const usable = candidates.filter(candidate => !candidate.instrumental && candidateLines(candidate).length > 0)
  if (!usable.length) return undefined

  const wanted = track.durationSeconds
  const has = (candidate: LyricCandidate) => Boolean(wanted && candidate.duration)
  const close = (candidate: LyricCandidate) => has(candidate) && Math.abs(wanted - candidate.duration) <= Math.max(8, wanted * EXACT_DURATION)
  const loose = (candidate: LyricCandidate) => has(candidate) && Math.abs(wanted - candidate.duration) <= Math.max(30, wanted * LOOSE_DURATION)
  const notACompilation = (candidate: LyricCandidate) => !has(candidate) || candidate.duration <= wanted * COMPILATION_RATIO

  const sameTitle = (candidate: LyricCandidate) => queries.some(q => q.title.trim() && songTitleIdentity(candidate.trackName) === songTitleIdentity(q.title))
  const sameArtist = (candidate: LyricCandidate) =>
    queries.some(q => q.artist.trim() && songTextIdentity(candidate.artistName) === songTextIdentity(q.artist))
  /** The artist is missing on our side, so the title has to carry the match alone. */
  const artistUnknown = queries.every(q => !q.artist.trim())

  // 1. Title, artist and duration all agree.
  const exact = bestCandidate(
    usable.filter(candidate => sameTitle(candidate) && sameArtist(candidate) && close(candidate)),
    wanted
  )
  if (exact) return {candidate: exact, tier: 'exact'}

  // 2. Title and artist agree; the duration is off but still the same performance.
  //
  // `recognizeSong` is the second opinion here: it strips a performer suffix and
  // compares the remaining titles, so "处处吻 杨千嬅" and "处处吻" are one song while
  // a genuinely different title is not. That is what lets a live cut through without
  // letting an unrelated song in.
  const artist = bestCandidate(
    usable.filter(
      candidate =>
        sameArtist(candidate) &&
        notACompilation(candidate) &&
        loose(candidate) &&
        queries.some(q => {
          const identity = (title: string) => recognizeSong({title, artist: q.artist})
          const left = identity(q.title)
          const right = identity(candidate.trackName)
          const editions = (value: {editions: Set<string>}) => [...value.editions].sort((a, b) => a.localeCompare(b)).join()
          return editions(left) === editions(right) && left.titles.some(t => right.titles.some(o => songTextIdentity(primarySongTitle(t)) === songTextIdentity(primarySongTitle(o))))
        })
    ),
    wanted
  )
  if (artist) return {candidate: artist, tier: 'artist'}

  // 2b. The singer matches exactly, the title is nearly identical (敕勒川 /
  // 敕勒歌 — a video's spelling vs. the catalogue's) and the durations agree.
  // The exact-title tiers above cannot see such a result, so without this a
  // song that the search engine clearly found stayed "no lyrics" until the
  // user picked it by hand. All three signals are required: a near title by
  // somebody else is a cover, and a near title of a different length by the
  // same singer may be another song. No duration on either side means no
  // auto-apply; the ranked list still offers it for a manual pick.
  const near = bestCandidate(
    usable.filter(
      candidate =>
        sameArtist(candidate) &&
        notACompilation(candidate) &&
        has(candidate) &&
        close(candidate) &&
        quasiSameTitle(candidate.trackName, queries)
    ),
    wanted
  )
  if (near) return {candidate: near, tier: 'near'}

  // 3. Title agrees and there is no artist to contradict it.
  //
  // Only when *our* artist is unknown. If the track names a singer and the candidate
  // names a different one, that is a cover, and this tier must not apply it — the
  // distinction between "we do not know" and "we know it differs" is the whole point
  // of asking the artist question before the title one.
  if (artistUnknown) {
    const title = bestCandidate(usable.filter(candidate => sameTitle(candidate) && notACompilation(candidate)), wanted)
    if (title) return {candidate: title, tier: 'title'}
  }

  // 4. Nothing is clean. Take the closest title among what is left.
  //
  // The user asked for this explicitly: a lyric that is roughly right beats an empty
  // panel, because it is visible immediately and「更换歌词」replaces it in two clicks.
  //
  // One exception is kept: when the track names a singer and the candidate names a
  // *different* one, the candidate is a cover of this song, and a cover's lyrics are
  // the wrong words for what is playing. That is not "roughly right", it is a
  // different performance being passed off as this one — so those are excluded here
  // rather than silently applied.
  const closest = bestCandidate(
    usable.filter(
      candidate =>
        notACompilation(candidate) &&
        sharesTitle(candidate.trackName, queries) &&
        !contradictsArtist(candidate, queries) &&
        // A caption naming several songs is a medley: the lyric of one of them would
        // only cover part of what is playing. Checked on the track's own title rather
        // than on `queries`, because a caller can pass a single resolved query and
        // the extra titles would be invisible there.
        quotedTitles(track.title) <= 1
    ),
    wanted
  )
  if (closest) return {candidate: closest, tier: 'closest'}
  return undefined
}

/**
 * How many distinct song titles the caption quotes.
 *
 * "王菲《红豆》《流年》连唱" is a medley: one video, several songs. Applying the lyric of
 * the first would show words that only cover part of what is playing, and the whole
 * point of the fallback tier is a lyric that is roughly right, not one that is
 * definitely incomplete.
 *
 * Counted from the raw title because that is where the evidence is: a caller can pass
 * a single resolved query, and then the second title would not appear anywhere else.
 */
function quotedTitles(title: string): number {
  const quoted = [...title.matchAll(/《([^《》]{1,40})》|「([^「」]{1,40})」/g)].map(match => songTitleIdentity(match[1] ?? match[2] ?? ''))
  return new Set(quoted.filter(Boolean)).size
}

/**
 * Whether the candidate names a performer that we know is not ours.
 *
 * Only a contradiction counts. An empty candidate artist, or an unknown one on our
 * side, is not evidence of anything and leaves the candidate eligible.
 */
function contradictsArtist(candidate: LyricCandidate, queries: SongQuery[]): boolean {
  const theirs = songTextIdentity(candidate.artistName)
  if (!theirs) return false
  const ours = queries.map(q => songTextIdentity(q.artist)).filter(Boolean)
  if (!ours.length) return false
  return !ours.includes(theirs)
}

/**
 * Whether two titles overlap enough to be the same song after folding.
 *
 * Looser than `songTitleIdentity` equality: either folded title containing the other
 * counts, so "人一个" matches "人一个 (Live)" and "人一个 纯享版" — the edition tail is
 * exactly what differs at this tier. An empty fold never matches, or every candidate
 * with an unparseable title would match every other.
 */
function sharesTitle(candidate: string, queries: SongQuery[]): boolean {
  const fold = (value: string) => songTitleIdentity(value).split('|')[0] ?? ''
  const left = fold(candidate)
  if (!left) return false
  return queries.some(q => {
    const right = fold(q.title)
    return Boolean(right) && (left.includes(right) || right.includes(left))
  })
}

/**
 * A title that is one character away from the requested one (敕勒川/敕勒歌).
 *
 * Stricter than `sharesTitle`: the titles must be the same length, at least
 * three characters, and differ in exactly one position. Two-character titles
 * (芒种 / 芒草) collide too easily and never reach this tier; titles that share
 * only one bigram, like 小幸运 / 小确幸, also fail the similarity floor.
 */
function quasiSameTitle(candidate: string, queries: SongQuery[]): boolean {
  const [left, ...leftEditions] = songTitleIdentity(candidate).split('|')
  if (!left) return false
  return queries.some(q => {
    const [right, ...rightEditions] = songTitleIdentity(q.title).split('|')
    if (!right || left === right) return false
    if (leftEditions.join('|') !== rightEditions.join('|')) return false
    // Same length, one character apart: 敕勒川 / 敕勒歌. Two-character titles
    // (芒种 vs 芒草) are too easy to confuse, so they stay out of this tier;
    // the exact artist and close duration above still have to agree.
    if (left.length !== right.length || left.length < 3) return false
    const differs = [...left].filter((character, index) => character !== right[index]).length
    if (differs !== 1) return false
    return songTokenSimilarity(left, right) >= 0.5
  })
}
