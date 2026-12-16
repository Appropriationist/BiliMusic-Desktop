const bvidPattern = /^BV[0-9a-z]{8,14}$/i

/** A web link that opens the exact part of a Bilibili video. */
export function bilibiliVideoLink(video: {bvid: string; page?: number}): string | undefined {
  if (!bvidPattern.test(video.bvid)) return undefined
  const page = video.page ?? 1
  return `https://www.bilibili.com/video/BV${video.bvid.slice(2)}?p=${Number.isSafeInteger(page) && page > 0 ? page : 1}`
}

export type CreatorVideoOrder = 'pubdate' | 'click'
export type BiliVideoDescription = {bvid: string; title: string; uploaderName: string; publishedAt: number | null; description: string | null}
export type BiliSearchItem = {publishedAt?: number; bvid: string; title: string; uploaderName: string; uploaderId: number; coverUrl: string; durationSeconds: number; playCount: number; description: string; typeId?: number}
export type BiliSearchPage = {items: BiliSearchItem[]; page: number; pageSize: number; total: number}
export type BiliFeedPage = {items: BiliSearchItem[]; nextPage: number | null}

/**
 * One hit from the scored search. `why` names the scoring rules that fired, so
 * a surprising ordering can be traced to a rule instead of guessed at.
 */
export type BiliScoredSearchItem = BiliSearchItem & {score: number; passed: boolean; why: string[]}
/** `best` is the index of the adopted hit, or null when nothing reached the pass threshold. */
export type BiliScoredSearchPage = {items: BiliScoredSearchItem[]; page: number; pageSize: number; total: number; best: number | null}

/** What kind of recording a version is. Ordered from most to least wanted. */
export type SongVersionKind = 'original' | 'live' | 'cover' | 'instrumental' | 'karaoke' | 'instructional' | 'unknown'

/** One playable version of a song. */
export type SongVersion = {
  bvid: string
  title: string
  uploaderName: string
  durationSeconds: number
  playCount: number
  coverUrl: string
  kind: SongVersionKind
  kindLabel: string
  score: number
  why: string[]
}

/**
 * A song with every version found for it.
 *
 * `best` indexes `versions` and is the entry to play; `exact` says whether it
 * cleared the scoring threshold, so a fuzzy match can be labelled instead of
 * silently presented as the answer.
 */
export type SongGroup = {
  title: string
  artist: string
  durationSeconds: number
  coverUrl: string
  versions: SongVersion[]
  best: number
  exact: boolean
  versionCount: number
}

export type SongSearchPage = {songs: SongGroup[]; searched: string[]}

/** One catalogue song. Deliberately no version data: versions are a second call. */
export type CatalogSong = {
  id: string
  name: string
  artist: string
  album: string | null
  durationSeconds: number
  coverUrl: string | null
}

/** A page of catalogue songs, with the paging facts a list needs. */
export type SongPage = {
  songs: CatalogSong[]
  nextOffset: number
  hasMore: boolean
  total: number
}

/** One song resolved to its Bilibili uploads. */
export type SongVersions = {
  song: CatalogSong
  group: SongGroup | null
  searched: string[]
}


/** Which search the user asked for. */
export type SearchMode = 'exact' | 'fuzzy'

const bilibiliVideoPattern = /^(?:www\.|m\.)?bilibili\.com\/video\/BV[0-9a-z]{8,14}\/?$/i
const b23Pattern = /^b23\.tv\/\S+$/i

function withoutScheme(value: string) {
  const scheme = /^https?:\/\//i.exec(value)
  return scheme ? value.slice(scheme[0].length) : value
}

function isBilibiliVideoUrl(value: string) {
  let rest = withoutScheme(value)
  // `(?:[?#]\S*)?$` only accepts a query/fragment made entirely of non-space
  // characters; reject the whole link otherwise, exactly like the anchored
  // pattern did.
  const suffix = rest.search(/[?#]/)
  if (suffix >= 0) {
    if (/\s/.test(rest.slice(suffix))) return false
    rest = rest.slice(0, suffix)
  }
  return bilibiliVideoPattern.test(rest)
}

export function isVideoSearchInput(input: string): boolean {
  const value = input.trim()
  return bvidPattern.test(value) || isBilibiliVideoUrl(value) || b23Pattern.test(withoutScheme(value))
}

export type BiliVideoPart = {cid: number; page: number; title: string; durationSeconds: number; coverUrl: string; firstFrameUrl?: string}
export type BiliVideoAccess = 'paid' | 'chargeExclusive' | 'chargeEarlyAccess'
export type BiliVideoParts = {access?: BiliVideoAccess; playCount?: number; chapterContext?: boolean; publishedAt?: number; season?: SeasonSummary; bvid: string; aid: number; title: string; coverUrl: string; uploaderName: string; uploaderId: number; parts: BiliVideoPart[]}
export type PlaybackSource = {qualityId: number; audioUrl: string; backupUrls: string[]; mimeType: string; codecs: string; bandwidth: number}
export type VideoSource = {videoUrl: string; mimeType: string; codecs: string; bandwidth: number}
export type DanmakuItem = {timeSeconds: number; mode: number; fontSize: number; color: number; text: string}
export type FavoriteFolder = {id: number; title: string; media_count: number}
export type FavoriteVideo = {pubtime?: number; aid?: number; bvid: string; title: string; cover: string; duration?: number; attr?: number; cnt_info?: {play?: number}}
export type FavoritePage = {medias?: FavoriteVideo[]; has_more: boolean}
export type LinkedFolder = {folderId: number; name: string; refreshedAt: number; videos: FavoriteVideo[]}
export type SeasonSummary = {id: number; uploaderId: number; title: string; coverUrl: string; uploaderName: string}
export type SeasonVideo = {publishedAt?: number; bvid: string; aid: number; cid: number; title: string; coverUrl: string; durationSeconds: number; playCount?: number; parts?: BiliVideoPart[]}
export type SeasonSection = {id: string; title: string; bvids: string[]}
export type Season = {unavailable: number; summary: SeasonSummary; tracks: SeasonVideo[]; sections?: SeasonSection[]}
