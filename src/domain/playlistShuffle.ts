/**
 * Reorder one playlist in place: a random permutation that keeps the same
 * artist apart where the counts allow it.
 *
 * This is deliberately not the playback shuffle mode. The caller writes the
 * returned id order back to the playlist, so the rows the user sees and the
 * order later plays are the same list; no playback mode is switched on.
 */
export type PlaylistShuffleRow = {readonly id: string; readonly artist?: string; readonly bvid?: string}

const unknownArtist = /^(?:未知|未知歌手|歌手未知|unknown(?: artist)?)$/i

/** Drop a trailing "(はなざわ かな)" / "（中文名）" gloss without a backtracking regex. */
function withoutGloss(value: string) {
  const pairs: [string, string][] = [
    ['(', ')'],
    ['（', '）']
  ]
  let result = value
  for (const [open, close] of pairs) {
    let start = 0
    while ((start = result.indexOf(open, start)) >= 0) {
      const end = result.indexOf(close, start + 1)
      if (end < 0) break
      result = result.slice(0, start) + result.slice(end + 1)
    }
  }
  return result
}

const creditSeparators = new Set(['/', '&', ',', '，', '、', ';', '；'])
const featWords = [' feat', ' ft', 'feat.', 'ft.']

/** The first artist named on a credit line; collaborations stay with that lead. */
function creditHead(value: string) {
  const text = value.toLowerCase().trim()
  if (!text || unknownArtist.test(text)) return ''
  let cut = text.length
  for (const separator of creditSeparators) {
    const at = text.indexOf(separator)
    if (at >= 0 && at < cut) cut = at
  }
  for (const word of featWords) {
    const at = text.indexOf(word)
    if (at >= 0 && at < cut) cut = at
  }
  return withoutGloss(text.slice(0, cut)).trim()
}

export {creditHead as leadArtist}

/** A row with no artist never groups with another row. */
const partyKey = (row: PlaylistShuffleRow | undefined) => {
  const head = creditHead(row?.artist ?? '')
  return head || `unknown:${row?.id ?? ''}`
}

function sameArtistRun(order: readonly string[], parties: ReadonlyMap<string, string>) {
  let score = 0
  for (let index = 1; index < order.length; index++) if (parties.get(order[index]) === parties.get(order[index - 1])) score++
  return score
}

function spreadDraw(rows: readonly PlaylistShuffleRow[], random: () => number, parties: ReadonlyMap<string, string>) {
  const unit = () => {
    const value = random()
    return Number.isFinite(value) ? Math.max(0, Math.min(0.9999999999999998, value)) : 0
  }
  const buckets = new Map<string, string[]>()
  for (const row of rows) {
    const bucket = buckets.get(parties.get(row.id)!)
    if (bucket) bucket.push(row.id)
    else buckets.set(parties.get(row.id)!, [row.id])
  }
  for (const bucket of buckets.values()) {
    for (let index = bucket.length - 1; index > 0; index--) {
      const swap = Math.floor(unit() * (index + 1))
      const value = bucket[index]
      bucket[index] = bucket[swap]
      bucket[swap] = value
    }
  }
  const order: string[] = []
  while (order.length < rows.length) {
    let keys = [...buckets.keys()].filter(key => buckets.get(key)!.length)
    const previous = order.length ? parties.get(order[order.length - 1]) : ''
    if (keys.length > 1) keys = keys.filter(key => key !== previous)
    // Weight by how many rows the artist has left: a singer with half the
    // playlist then appears throughout it instead of in one block.
    let target = unit() * keys.reduce((sum, key) => sum + buckets.get(key)!.length, 0)
    let pick = keys[keys.length - 1]
    for (const key of keys) {
      target -= buckets.get(key)!.length
      if (target < 0) {
        pick = key
        break
      }
    }
    order.push(buckets.get(pick)!.shift()!)
  }
  return order
}

export function shufflePlaylistOrder(rows: readonly PlaylistShuffleRow[], random: () => number = Math.random): string[] {
  const original = rows.map(row => row.id)
  if (rows.length < 2) return original
  const parties = new Map(rows.map(row => [row.id, partyKey(row)]))
  const byId = new Map(rows.map(row => [row.id, row]))
  let best: string[] = []
  let bestScore = Infinity
  // Several draws, not one: a single draw can leave a run of the same singer;
  // the best-spread draw is the one written back.
  for (let attempt = 0; attempt < 24; attempt++) {
    const order = spreadDraw(rows, random, parties)
    let score = sameArtistRun(order, parties) * 100
    for (let index = 1; index < order.length; index++) {
      if (byId.get(order[index])?.bvid && byId.get(order[index])?.bvid === byId.get(order[index - 1])?.bvid) score += 240
    }
    if (score < bestScore) {
      best = order
      bestScore = score
    }
  }
  if (best.join('\u0000') === original.join('\u0000')) {
    // The row order is the operation's visible result; the same order would
    // look like nothing happened. Swap two rows even if that costs a penalty.
    const swap = 1
    ;[best[0], best[swap]] = [best[swap], best[0]]
  }
  return best
}

/**
 * The two lists `playlist_reorder` expects. Imported playlists keep unmatchable
 * rows in their import register rather than in `playlist_items`; only the bound
 * rows can be placed by the ordered list, and the pending rows keep their slots.
 */
export function shufflePlaylistPlan(playlistId: string, rows: readonly PlaylistShuffleRow[], random: () => number = Math.random) {
  const expected = rows.map(row => row.id)
  const shuffled = shufflePlaylistOrder(rows, random)
  if (!playlistId.startsWith('import:')) return {expected, ordered: shuffled}
  const bound = new Set(expected.filter(id => !id.startsWith('entry:')))
  return {expected: expected.filter(id => bound.has(id)), ordered: shuffled.filter(id => bound.has(id))}
}
