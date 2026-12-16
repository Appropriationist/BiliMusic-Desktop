import {useEffect, useMemo} from 'react'
import {useQuery, useQueryClient} from '@tanstack/react-query'
import {accountQueryKey} from '../../services/queryKeys'
import {loadImportedEntries, repairImportedMetadata} from '../../services/importedEntries'
import {accountEpoch} from '../../services/accountScope'
import type {Playlist} from '../../domain/library'
import type {ImportedEntry} from '../../domain/importedEntry'

const emptyEntries: ImportedEntry[] = []
const repairAttempted = new Set<string>()

/** Entries from a NetEase import whose artist/duration was dropped by an old
 * build. A bare numeric source id is NetEase; other providers carry a prefix. */
function needsMetadataRepair(entry: ImportedEntry) {
  return entry.song.artists.length === 0 && /^\d+$/.test(entry.song.sourceId) && !(entry.song.durationSeconds && entry.song.durationSeconds > 0)
}

export function useImportedPlaylist(playlist?: Playlist) {
  const client = useQueryClient()
  // The prefix only avoids unnecessary reads. Entry provenance, not the prefix,
  // decides whether an individual song can be replaced.
  const enabled = Boolean(playlist?.id.startsWith('import:') && !playlist.isSystem && !playlist.biliFolderId)
  const query = useQuery({
    queryKey: accountQueryKey('imported-entries', playlist?.id),
    queryFn: () => loadImportedEntries(playlist!.id),
    enabled,
    staleTime: 30_000
  })
  useEffect(() => {
    if (!enabled) return
    const refresh = () => {
      void client.invalidateQueries({queryKey: accountQueryKey('imported-entries', playlist?.id)})
    }
    window.addEventListener('bilimusic-import-updated', refresh)
    window.addEventListener('bilimusic-library-synced', refresh)
    return () => {
      window.removeEventListener('bilimusic-import-updated', refresh)
      window.removeEventListener('bilimusic-library-synced', refresh)
    }
  }, [enabled, playlist?.id, client])
  const entries = query.data?.entries || emptyEntries
  const repairKey = `${accountEpoch()}\n${playlist?.id}`
  useEffect(() => {
    if (!enabled || !playlist || repairAttempted.has(repairKey) || !entries.some(needsMetadataRepair)) return
    repairAttempted.add(repairKey)
    void repairImportedMetadata(playlist.id)
      .then(repaired => {
        if (!repaired.length) return
        window.dispatchEvent(new Event('bilimusic-import-updated'))
        window.dispatchEvent(new Event('bilimusic-data-changed'))
      })
      .catch(() => undefined)
  }, [enabled, playlist, entries, repairKey])
  const byTrack = useMemo(() => new Map(entries.filter(entry => entry.trackId).map(entry => [entry.trackId!, entry])), [entries])
  const missing = useMemo(() => entries.filter(entry => !entry.trackId), [entries])
  return {...query, entries, byTrack, missing}
}
