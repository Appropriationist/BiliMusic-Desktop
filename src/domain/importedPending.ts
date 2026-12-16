import type {ImportedEntry} from './importedEntry'
import type {Track} from './track'

/**
 * An imported playlist is seeded straight from the source list: title, artists,
 * album, cover and duration are known immediately, but no Bilibili video is.
 * An unbound row is a placeholder whose ID is the entry ID (entry IDs already
 * live in their own `entry:` namespace, valid in the imported-playlist order).
 * The first time it is played (or just before) it is resolved to a real video
 * and replaced in the queue by the bound track.
 */
export const isPendingImportTrack = (track: Pick<Track, 'id'>) => track.id.startsWith('entry:')

export function pendingImportTrack(entry: ImportedEntry): Track {
  const song = entry.song
  return {
    id: entry.entryId,
    source: {provider: 'bilibili', bvid: '', cid: 0, page: 0},
    title: song.title,
    displayTitle: song.title,
    artist: song.artists.join(' / ') || undefined,
    album: song.album,
    coverUrl: song.coverUrl,
    durationSeconds: song.durationSeconds ?? 0,
    liked: false,
    resolveParts: false,
    importedEntry: entry
  }
}

/** The entry behind an unbound placeholder row. */
export const pendingImportEntry = (track: Pick<Track, 'id' | 'importedEntry'>) => (isPendingImportTrack(track) ? track.importedEntry : undefined)

/**
 * Present an imported playlist's rows in their saved slot order.
 *
 * `tracks` come from playlist_tracks (bound videos and tracks added by hand);
 * `order` is the imported-playlist order register, holding entry IDs for
 * unbound rows and track IDs (or entry IDs) for bound ones. Without a saved
 * order the source playlist order places every entry, including pending ones,
 * and tracks added by hand follow at the end. A saved order always wins, and
 * the bound-vs-entry duplication is resolved in favour of the bound track.
 */
export function mergeImportedTracks(tracks: readonly Track[], entries: readonly ImportedEntry[], order?: readonly string[]): Track[] {
  if (!entries.length) return [...tracks]
  const trackIds = new Set(tracks.map(track => track.id))
  const byTrack = new Map(tracks.map(track => [track.id, track]))
  const slots = new Map<string, Track>()
  const orderedKeys = new Map<string, string>()
  for (const entry of entries) {
    const bound = entry.trackId && trackIds.has(entry.trackId) ? byTrack.get(entry.trackId) : undefined
    if (bound) {
      slots.set(bound.id, bound)
      orderedKeys.set(entry.entryId, bound.id)
    } else if (!entry.trackId) {
      if (!slots.has(entry.entryId)) slots.set(entry.entryId, pendingImportTrack(entry))
      orderedKeys.set(entry.entryId, entry.entryId)
    }
  }
  for (const track of tracks) if (!slots.has(track.id)) slots.set(track.id, track)
  const ordered: string[] = []
  const seen = new Set<string>()
  const take = (id: string) => {
    if (!slots.has(id) || seen.has(id)) return
    seen.add(id)
    ordered.push(id)
  }
  for (const id of order ?? []) take(orderedKeys.get(id) ?? id)
  for (const entry of [...entries].sort((a, b) => a.order - b.order || a.entryId.localeCompare(b.entryId))) {
    take(entry.entryId)
    if (entry.trackId) take(entry.trackId)
  }
  for (const track of tracks) take(track.id)
  return ordered.flatMap(id => {
    const track = slots.get(id)
    return track ? [track] : []
  })
}
