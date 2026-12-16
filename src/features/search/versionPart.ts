import type {BiliVideoParts} from '../../domain/bilibili'

/**
 * The version list is one row per upload, but one Bilibili upload can pack
 * several recordings into its parts — a karaoke wall commonly has an off-vocal
 * and an on-vocal part. Picking `parts[0]` inside a source picker therefore
 * played the accompaniment while the list was offering a 4-minute song, and the
 * next transport action played the other part as if it were another song.
 *
 * Decide on the part's own title first: an instrumental marker in a single
 * part is decisive, and the same words in a video title are only a hint when
 * parts disagree. Duration then chooses the part nearest the catalogue row.
 */
export function pickVersionPart(detail: BiliVideoParts, song: {readonly durationSeconds?: number; readonly name?: string}) {
  const parts = detail.parts
  if (!parts.length) return undefined
  if (parts.length === 1) return parts[0]
  const instrumental = /伴奏|纯音乐|无人声|消音|去人声|off[ -]?vocal|instrumental|karaoke|卡拉ok|\bktv\b|ニコカラ/i
  const vocal = /人声|原唱|(?:^|[^a-z])on[ -]?vocal|full(?: version)?|完整版|正式版/i
  // A karaoke/off-vocal row wants the accompaniment part; it is the row's own
  // identity, not a mismatch to correct.
  const wantsInstrumental = instrumental.test(song.name || '')
  const wanted = song.durationSeconds || 0
  const ranked = parts
    .map((part, index) => {
      const title = part.title || detail.title
      let score = 0
      if (instrumental.test(title)) score += wantsInstrumental ? 100 : -100
      else if (vocal.test(title)) score += wantsInstrumental ? -100 : 30
      if (wanted > 0 && part.durationSeconds > 0) {
        score -= Math.abs(part.durationSeconds - wanted) / Math.max(8, wanted * 0.05)
      }
      return {part, index, score}
    })
    .sort((a, b) => b.score - a.score)
  // A karaoke upload with only an instrumental part has nothing to prefer: the
  // caller still gets a playable part rather than an error.
  return ranked[0].part
}
