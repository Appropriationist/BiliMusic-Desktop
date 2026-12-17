import {useEffect, useState, type ReactNode} from 'react'
import {useQuery, useQueryClient} from '@tanstack/react-query'
import {RefreshCw} from '../../shared/icons'
import type {Track} from '../../domain/track'
import {commandErrorMessage, listReplaceTargets} from '../../services/desktopApi'
import {loadImportedEntries} from '../../services/importedEntries'
import {accountQueryKey} from '../../services/queryKeys'
import {CollectionDialog} from '../../shared/CollectionDialog'
import {ReplacementSearch} from './ReplacementDialog'

function frame(body: ReactNode, renderDialog: ((body: ReactNode) => ReactNode) | undefined, onClose: () => void) {
  return renderDialog ? (
    renderDialog(body)
  ) : (
    <CollectionDialog title="更换视频" mobileSheet className="import-match-dialog replacement-dialog" onClose={onClose}>
      {body}
    </CollectionDialog>
  )
}

/**
 * The current-video chooser, for any song that can be playing.
 *
 * There are three possible homes for the choice:
 * - an imported row: write through the import-entry binding, as before;
 * - a normal/favorites playlist row: choose which editable playlist owns the
 *   row, then use the normal playlist replacement;
 * - nothing editable (search, version page, unsaved row): replace only this
 *   playback and say so. The dialog never silently writes to a random list.
 */
export function PlayingVideoReplacement({track, renderDialog, onClose}: {track: Track; renderDialog?: (body: ReactNode) => ReactNode; onClose: () => void}) {
  useEffect(() => {
    window.addEventListener('bilimusic-account-changing', onClose)
    return () => window.removeEventListener('bilimusic-account-changing', onClose)
  }, [onClose])
  return track.importedEntry ? (
    <ImportedReplacement track={track} renderDialog={renderDialog} onClose={onClose} />
  ) : (
    <PlaylistReplacement track={track} renderDialog={renderDialog} onClose={onClose} />
  )
}

/** A queue snapshot isn't a write revision: re-read the canonical binding. */
function ImportedReplacement({track, renderDialog, onClose}: {track: Track; renderDialog?: (body: ReactNode) => ReactNode; onClose: () => void}) {
  const client = useQueryClient()
  const playlistId = track.importedEntry?.playlistId || ''
  const query = useQuery({queryKey: accountQueryKey('imported-entries', playlistId), queryFn: () => loadImportedEntries(playlistId), enabled: Boolean(playlistId), staleTime: 0})
  const entry = query.data?.entries.find(e => e.entryId === track.importedEntry?.entryId && e.trackId === track.id)
  const [sessionOnly, setSessionOnly] = useState(false)
  if (sessionOnly) {
    return frame(
      <ReplacementSearch
        sessionOnly
        currentTrack={track}
        onClose={onClose}
        onSaved={() => onClose()}
      />,
      renderDialog,
      onClose
    )
  }
  if (!query.data || !entry) {
    const body =
      query.isPending ? (
        <p role="status">正在读取…</p>
      ) : (
        <div className="playing-replacement-targets">
          <p role="alert" className="import-match-notice">
            歌曲来源已变化，无法再写回原歌单。
          </p>
          <button type="button" className="collection-flat-button" onClick={() => setSessionOnly(true)}>
            只更换本次播放
          </button>
        </div>
      )
    return frame(body, renderDialog, onClose)
  }
  return frame(
    <ReplacementSearch
      entry={entry}
      session={query.data.session}
      currentTrack={track}
      onClose={onClose}
      onSaved={() => {
        for (const key of ['library', 'playlists', 'imported-entries']) void client.invalidateQueries({queryKey: accountQueryKey(key)})
        onClose()
      }}
    />,
    renderDialog,
    onClose
  )
}

/** Normal and favorites rows: pick the editable list that owns the choice. */
function PlaylistReplacement({track, renderDialog, onClose}: {track: Track; renderDialog?: (body: ReactNode) => ReactNode; onClose: () => void}) {
  const client = useQueryClient()
  const targets = useQuery({
    queryKey: accountQueryKey('replace-targets', track.id),
    queryFn: () => listReplaceTargets(track.id),
    staleTime: 0,
    retry: false
  })
  const [choice, setChoice] = useState<{kind: 'playlist'; id: string; name: string} | {kind: 'session'} | null>(null)
  const closeAndRefresh = () => {
    for (const key of ['library', 'playlists', 'home-recent']) void client.invalidateQueries({queryKey: accountQueryKey(key)})
    onClose()
  }
  if (choice?.kind === 'playlist') {
    return frame(
      <ReplacementSearch playlistId={choice.id} currentTrack={track} onClose={onClose} onSaved={closeAndRefresh} />,
      renderDialog,
      onClose
    )
  }
  if (choice?.kind === 'session') {
    return frame(
      <ReplacementSearch sessionOnly currentTrack={track} onClose={onClose} onSaved={() => onClose()} />,
      renderDialog,
      onClose
    )
  }
  const saved = targets.data ?? []
  const body = (
    <div className="playing-replacement-targets">
      <p className="playing-replacement-note">
        {targets.isPending
          ? '正在查找这首歌保存的位置…'
          : targets.isError
            ? '暂时无法读取歌单。可以只更换本次播放的视频。'
            : saved.length
              ? saved.length > 1
                ? '选择要更换视频的歌单。其他歌单里的同一首歌不会改变。'
                : '选择要更换视频的歌单。'
              : '这首歌没有保存在可编辑的歌单里。可以只更换本次播放的视频，下次从列表播放仍使用原视频。'}
      </p>
      {targets.isError && (
        <p role="alert" className="import-match-error">
          {commandErrorMessage(targets.error)}
        </p>
      )}
      {saved.length > 0 && (
        <div className="playing-replacement-target-list" role="group" aria-label="选择要更换视频的歌单">
          {saved.map(target => (
            <button key={target.id} type="button" className="collection-flat-button" onClick={() => setChoice({kind: 'playlist', id: target.id, name: target.name})}>
              {target.name}
            </button>
          ))}
        </div>
      )}
      <button type="button" className="collection-primary playing-replacement-session" onClick={() => setChoice({kind: 'session'})}>
        <RefreshCw size={15} />
        仅本次播放更换视频
      </button>
      <p className="playing-replacement-note">仅本次播放：不会写入歌单或「我喜欢」，下次从列表播放仍使用原视频。</p>
    </div>
  )
  return frame(body, renderDialog, onClose)
}
