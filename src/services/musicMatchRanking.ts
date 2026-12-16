import type {CatalogCandidate} from '../domain/library'
import type {LyricCandidate} from '../domain/lyrics'
import {songQueries, songTitleIdentity, songTokenSimilarity, type SongQuery} from '../domain/songIdentity'
const domestic = (provider: string) => (/netease|网易云|qq/i.test(provider) ? 1.5 : 0)
/**
 * How well one result answers the query.
 *
 * The artist is not a tie-breaker. Searching "敕勒川 吴梦雪" used to put
 * 野孩子's 《敕勒川》 (exact title, wrong singer, album 《大桥下面》) above
 * 吴梦雪's 《敕勒歌》 (one-character title difference, exact singer) because
 * an exact title was worth 70 and an exact artist only 28. Two results that
 * each match one field are not equally convincing: when the singer agrees
 * and the title is nearly identical, this is the same recording with a
 * different title spelling, while an exact title by somebody else is a
 * different performance. The title and artist therefore contribute at
 * comparable weights: 60 for an exact title, 40 for an exact artist, and
 * proportional fuzzy credit otherwise. An exact title + exact artist still
 * scores 100, so "明显弱匹配" can still not pass an exact result.
 */
function relevance(title: string, artist: string, queries: SongQuery[]) {
  return Math.max(
    0,
    ...queries.map(query => {
      const sameTitle = Boolean(query.title.trim()) && songTitleIdentity(title) === songTitleIdentity(query.title)
      const titleScore = sameTitle ? 1 : songTokenSimilarity(title, query.title)
      const artistScore = query.artist.trim() ? songTokenSimilarity(artist, query.artist) : 1
      return titleScore * 60 + artistScore * 40
    })
  )
}
// Source preference is deliberately tiny: a substantially weaker title/artist match cannot win.
export function rankLyricCandidates(items: LyricCandidate[], title: string, artist = '', duration = 0, queries = songQueries({title, artist})) {
  const score = (item: LyricCandidate) => relevance(item.trackName, item.artistName, queries) + domestic(item.provider) + (item.syncedLyrics ? 1 : 0) - (duration > 0 && item.duration > 0 ? Math.min(12, Math.abs(duration - item.duration) / 3) : 0)
  return [...items].sort((a, b) => score(b) - score(a))
}
export function rankCatalogCandidates(items: CatalogCandidate[], title: string, artist = '', queries = songQueries({title, artist})) {
  const score = (item: CatalogCandidate) => relevance(item.trackName, item.artistName, queries) + domestic(item.source) + (item.artworkUrl ? 0.5 : 0)
  return [...items].sort((a, b) => score(b) - score(a))
}
