import {LocateCurrentButton} from '../../shared/LocateCurrentButton'
import {ConfirmRemovalDialog} from '../../shared/ConfirmRemovalDialog'
import {useListRows} from '../../shared/useListRows'
import {afterListMotion} from '../../shared/navigationListMotion'
import {useListDataDuringNavigation, useListReveal} from '../../shared/useListMotion'
import {ListSkeleton} from '../../shared/ListSkeleton'
import {offlineUnavailable, useOfflinePlayback} from '../player/offlinePlayback'
import {trackSubtitle} from '../../domain/sourceTitle'
import {accountQueryKey} from '../../services/queryKeys'
import {useDownloadedTrackIds} from '../downloads/useDownloadedTrackIds'
import {accountEpoch} from '../../services/accountScope'
import {useQuery, useQueryClient} from '@tanstack/react-query'
import {Heart, Library, ListPlus, Play, Search} from '../../shared/icons'
import {beginFavorite, confirmLiked, useFavoriteIntent} from './favoriteIntent'
import {useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react'
import type {Track} from '../../domain/track'
import {commandErrorMessage, FAVORITES_PLAYLIST_ID, listLibraryTracks, listPlaylistTracks, listRecentTracks, removeSavedTracks, removeTracksFromPlaylist, reorderPlaylist, toggleStoredFavorite} from '../../services/desktopApi'
import {createPortal} from 'react-dom'
import type {Playlist} from '../../domain/library'
import {playlistTrackTitle, sortPlaylistTracks, sortTracks} from '../../services/listOrdering'
import {playlistEntity} from '../../services/listPreferences'
import {hydrateSourceTitles} from '../player/sourceTitles'
import {hydrateVisibleTracks} from '../sync/librarySync'
import {ActionMenu} from '../../shared/ActionMenu'
import {Artwork} from '../../shared/Artwork'
import {ListBackToTop} from '../../shared/ListBackToTop'
import {useOrganizer} from '../../shared/useOrganizer'
import {ListSearch, matchesTrackSearch} from '../../shared/ListSearch'
import {ListSort, useListSort} from '../../shared/ListSort'
import {PlayingMark} from '../../shared/PlayingMark'
import type {TabOption} from '../../shared/SegmentedTabs'
import {SegmentedTabs} from '../../shared/SegmentedTabs'
import {formatTrackDuration} from '../../shared/time'
import {useCompactLayout} from '../../shared/useCompactLayout'
import {useLocateCurrentRow} from '../../shared/useLocateCurrentRow'
import {SwipeTabPages} from '../../shared/SwipeTabPages'
import {CollectionsView} from '../collections/CollectionsView'
import {CreatorsView} from '../collections/CreatorsView'
import type {Collection} from '../../services/collections'
import {PlaylistsView} from './PlaylistsView'
import {usePlayerStore} from '../player/playerStore'
import {PlaylistMenu} from './PlaylistEntry'
import {showTrackMenu} from './trackActionStore'
import {TrackMenuButton} from './TrackMenuButton'
import {BatchTrackActions, useTrackSelection} from './useTrackSelection'
import {useMarqueeSelection} from './useMarqueeSelection'
import './library.css'
import {useImportedPlaylist} from './useImportedPlaylist'
import {isPendingImportTrack} from '../../domain/importedPending'
import {importResolutionFailure, importResolutionVersion, subscribeImportResolutionFailures} from '../player/importResolutionState'
import {HistoryDeleteDialog} from './HistoryDeleteDialog'
import {ReplacementDialog} from './ReplacementDialog'
import {PlaylistDuplicateReview, usePlaylistDuplicateNotice} from './PlaylistDuplicates'
import {canEditPlaylistTracks} from './playlistEditing'
import type {ImportedEntry, ImportedEntriesSnapshot} from '../../domain/importedEntry'

export type LibraryTab = 'recent' | 'playlists' | 'collections' | 'creators'
export type LibraryScope = 'home' | 'library'
// The home page only carries recently played tracks. Songs that were liked or
// added to a playlist live in that playlist (including the default 「我喜欢」),
// so the library has no separate saved-tracks tab.
const homeTabs: TabOption<LibraryTab>[] = [{id: 'recent', label: '最近播放'}]
const musicTabs: TabOption<LibraryTab>[] = [
  {id: 'playlists', label: '歌单'},
  {id: 'collections', label: '收藏'},
  {id: 'creators', label: '关注'}
]
export function MusicLibraryView({
  tab,
  onTabChange,
  fill,
  scope = 'library',
  scrollable = false,
  active = true,
  playlists,
  playlistsLoading,
  onOpenPlaylist,
  onPlaylistRemoved,
  onCreatePlaylist,
  onImportPlaylist,
  onOpenCollection,
  onOpenFolder,
  onOpenCreatorFolder
}: {
  readonly tab: LibraryTab
  readonly onTabChange: (tab: LibraryTab) => void
  readonly fill?: boolean
  readonly scope?: LibraryScope
  /** Inline (non-pager) tabs for a host page that scrolls vertically. */
  readonly scrollable?: boolean
  readonly active?: boolean
  readonly playlists: Playlist[]
  readonly playlistsLoading?: boolean
  readonly onOpenPlaylist: (id: string) => void
  readonly onPlaylistRemoved: (id: string) => void
  readonly onCreatePlaylist: () => void
  readonly onImportPlaylist: () => void
  readonly onOpenCollection: (item: Collection) => void
  readonly onOpenFolder: (id: string) => void
  readonly onOpenCreatorFolder: (id: string) => void
}) {
  const tabs = scope === 'home' ? homeTabs : musicTabs
  const panel = (pane: LibraryTab, selected: boolean) =>
    pane === 'recent' ? (
      <LibraryView recent active={selected} />
    ) : pane === 'playlists' ? (
      <PlaylistsView
        playlists={playlists}
        loading={playlistsLoading}
        onOpen={onOpenPlaylist}
        onRemoved={onPlaylistRemoved}
        onCreate={onCreatePlaylist}
        onImport={onImportPlaylist}
        onCollectionOpen={onOpenCollection}
        onOpenFolder={onOpenFolder}
        section="playlists"
        onSectionChange={() => undefined}
        embedded
      />
    ) : pane === 'collections' ? (
      <CollectionsView hideHeading onOpenFolder={onOpenFolder} onOpenLinked={onOpenPlaylist} onLinkedRemoved={onPlaylistRemoved} onSelect={onOpenCollection} />
    ) : (
      <CreatorsView followed onOpen={onOpenCollection} onOpenFolder={onOpenCreatorFolder} />
    )
  if (scrollable)
    return (
      <div className="music-library music-library-inline">
        {tabs.length > 1 && <SegmentedTabs tabs={tabs} value={tab} onChange={onTabChange} idPrefix={`${scope}-tab`} panelId={`${scope}-music-panel`} label="我的音乐" className="library-tabs" />}
        <div id={`${scope}-music-panel`} role="tabpanel" aria-labelledby={tabs.length > 1 ? `${scope}-tab-${tab}` : undefined}>
          <div className="segmented-panel" key={tab}>{panel(tab, active)}</div>
        </div>
      </div>
    )
  return (
    <div className="music-library">
      <SwipeTabPages
        tabs={tabs}
        value={tab}
        onChange={onTabChange}
        idPrefix="library-tab"
        panelId="music-library-panel"
        label="音乐库视图"
        className="library-tabs"
        fill={fill}
        renderPanel={(pane, selected) => {
          const content = panel(pane, active && selected)
          return content
        }}
      />
    </div>
  )
}

export function LibraryView({
  recent = false,
  active = true,
  playlist,
  onPlaylistDeleted,
  onRematchImported,
  onPreviewLyrics,
  lyricsPresent
}: {
  readonly recent?: boolean
  readonly active?: boolean
  readonly playlist?: Playlist
  readonly onPlaylistDeleted?: () => void
  readonly onRematchImported?: (playlist: Playlist) => void
  readonly onPreviewLyrics?: () => void
  readonly lyricsPresent?: boolean
}) {
  const client = useQueryClient()
  const compact = useCompactLayout()
  const play = usePlayerStore(state => state.playFromList)
  const playAll = usePlayerStore(state => state.playAll)
  const offline = useOfflinePlayback()
  const playNext = usePlayerStore(state => state.playNext)
  const updatePlayerTrack = usePlayerStore(state => state.updateTrack)
  const tracks = useQuery({queryKey: accountQueryKey('library', recent ? 'recent' : 'saved', playlist?.id), queryFn: () => (playlist ? listPlaylistTracks(playlist.id) : recent ? listRecentTracks() : listLibraryTracks(false, true))})
  /*
    Which tracks are already downloaded, so the menu does not offer to download one
    that is. Shared hook: the same fact is needed by every list that can open a
    track menu.
  */
  const downloadedIds = useDownloadedTrackIds()
  const trackRows = useListDataDuringNavigation(tracks.data, recent ? 'recent' : playlist?.id)
  const loadingTracks = tracks.isLoading || Boolean(tracks.data && !trackRows)
  const imported = useImportedPlaylist(playlist)
  useSyncExternalStore(subscribeImportResolutionFailures, importResolutionVersion, importResolutionVersion)
  const [replacement, setReplacement] = useState<ImportedEntry>()
  const [replaceTrack, setReplaceTrack] = useState<Track>()
  const currentId = usePlayerStore(state => state.current?.id)
  const grid = useRef<HTMLDivElement>(null)
  const [filter, setFilter] = useState('')
  const sortEntity = playlist ? playlistEntity(playlist) : 'view:saved'
  const listSort = useListSort(sortEntity)
  const isFavorites = playlist?.id === FAVORITES_PLAYLIST_ID
  const editable = canEditPlaylistTracks(playlist)
  const visibleTracks = useMemo(() => {
    const sorted = playlist ? sortPlaylistTracks(trackRows || [], listSort.rule, listSort.dates, listSort.playCounts, imported.byTrack, editable) : sortTracks(trackRows || [], recent ? 'source:asc' : listSort.rule, listSort.dates, listSort.playCounts)
    if (!filter.trim()) return sorted
    return sorted.filter(track => {
      const song = imported.byTrack.get(track.id)?.song
      return matchesTrackSearch(track, filter) || Boolean(song && `${song.title} ${song.artists.join(' ')} ${song.album || ''}`.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()))
    })
  }, [trackRows, playlist, recent, listSort.rule, listSort.dates, listSort.playCounts, imported.byTrack, filter, editable])
  useListReveal(grid, loadingTracks, visibleTracks.length > 0, active)
  const selection = useTrackSelection(visibleTracks)
  // The selection a drag starts from, so an additive drag extends rather than
  // replaces. A ref because the marquee hook reads it on pointerdown.
  const previousIds = useRef<string[]>([])
  previousIds.current = [...selection.ids]

  useEffect(() => {
    setFilter('')
    selection.exit()
  }, [playlist?.id, recent])
  const [historyDelete, setHistoryDelete] = useState<Track[]>()
  const [deleteNotice, setDeleteNotice] = useState('')
  const [favoriteError, setFavoriteError] = useState('')
  const [favoriteOverrides, setFavoriteOverrides] = useState<Record<string, boolean>>({})
  const [favoritePending, setFavoritePending] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    if (!active || !trackRows?.length) return
    return afterListMotion(() => {
      const unknownDurations = trackRows.filter(track => !track.durationSeconds)
      const knownDurations = trackRows.filter(track => track.durationSeconds > 0)
      void hydrateSourceTitles(
        [...unknownDurations, ...knownDurations].map(track => track.id),
        client
      ).catch(() => undefined)
      void hydrateVisibleTracks(trackRows, client).catch(() => undefined)
    })
  }, [trackRows, client, active])
  const refresh = () => Promise.all([client.invalidateQueries({queryKey: accountQueryKey('library')}), client.invalidateQueries({queryKey: accountQueryKey('playlists')}), client.invalidateQueries({queryKey: accountQueryKey('home-recent')})])
  const [savedDelete, setSavedDelete] = useState<Track[]>()
  // Subscribe once for the whole list: after the shared dialog or another row
  // confirms a like, every heart in this view sees the same answer, not a
  // stale `track.liked` from the last query result.
  const favoriteSession = useFavoriteIntent(state => state.liked)
  const favoriteStateFor = (track: Track) => favoriteSession[track.id] ?? favoriteOverrides[track.id] ?? track.liked
  const removeSaved = async (selected: Track[], current: () => boolean) => {
    const epoch = accountEpoch()
    await removeSavedTracks(selected.map(track => track.id))
    if (!current() || epoch !== accountEpoch()) return
    selected.forEach(track => {
      updatePlayerTrack({...track, liked: false})
      confirmLiked(track.id, false)
    })
    selection.exit()
    setDeleteNotice(`已从音乐库移除 ${selected.length} 首`)
    await refresh()
  }
  /*
    Deletion requested from the right-click menu.

    The menu knows which tracks were selected but not what list they are in, so it
    only announces the request; this list decides what "delete" means here. History
    rows are deleted outright, playlist rows are removed from the playlist — the
    same split the batch toolbar makes.
  */
  useEffect(() => {
    const onRemove = (event: Event) => {
      const detail = (event as CustomEvent<Track[]>).detail
      if (!Array.isArray(detail) || !detail.length) return
      if (recent) {
        setHistoryDelete(detail)
        return
      }
      if (!playlist) {
        setSavedDelete(detail)
        return
      }
      if (playlist) {
        const epoch = accountEpoch()
        void removeTracksFromPlaylist(
          playlist.id,
          detail.map(track => track.id)
        )
          .then(() => {
            if (epoch !== accountEpoch()) return
            selection.exit()
            setDeleteNotice(`已从歌单移除 ${detail.length} 首`)
            return refresh()
          })
          .catch((cause: unknown) => setDeleteNotice(commandErrorMessage(cause)))
      }
    }
    window.addEventListener('bilimusic-remove-tracks', onRemove)
    return () => window.removeEventListener('bilimusic-remove-tracks', onRemove)
  }, [recent, playlist, refresh, selection])
  const organizer = useOrganizer(editable && !filter.trim() ? visibleTracks.map(track => ({id: track.id, name: playlistTrackTitle(track)})) : [], '整理曲目', {
    expected: trackRows?.map(track => track.id),
    saveOrder: async (expected, ordered) => {
      const epoch = accountEpoch()
      await reorderPlaylist(playlist!.id, expected, ordered)
      if (epoch !== accountEpoch()) return
      await Promise.all([refresh(), client.invalidateQueries({queryKey: accountQueryKey('list-preferences')})])
    }
  })
  const displayTracks = organizer.order(visibleTracks, track => track.id)
  /*
    Drag-to-select over the list.

    Always on, not only in 多选 mode: the gesture is how a file manager works, and
    making the user enter a mode first is the extra step this is meant to remove.
    A plain click that never moves clears the selection, which is also what a file
    manager does; anything the drag catches switches the list into 多选 so the
    batch toolbar appears.
  */
  const marquee = useMarqueeSelection({
    container: grid,
    items: displayTracks.map(track => ({id: track.id})),
    rowAttribute: 'data-track-id',
    enabled: active && displayTracks.length > 0 && !organizer.editing,
    selectionMode: selection.selecting,
    onSelect: (ids, additive) => selection.selectMany(ids, additive, previousIds.current)
  })
  const playingIndex = playlist ? displayTracks.findIndex(track => track.id === currentId) : -1
  const locateCurrent = useLocateCurrentRow(grid, Boolean(playlist) && active, playingIndex >= 0 ? currentId : undefined)
  const rendered = useListRows(displayTracks, sortEntity, {active, through: playingIndex, manualFallback: true, all: organizer.editing})
  const duplicates = usePlaylistDuplicateNotice(editable && active ? playlist!.id : undefined, trackRows ?? [])
  useEffect(() => {
    organizer.cancel()
    setReplaceTrack(undefined)
  }, [playlist?.id])
  const replaced = (snapshot: ImportedEntriesSnapshot) => {
    const epoch = accountEpoch(),
      entryId = replacement?.entryId
    client.setQueryData(accountQueryKey('imported-entries', playlist?.id), snapshot)
    setReplacement(undefined)
    void refresh().then(() =>
      requestAnimationFrame(() => {
        if (epoch !== accountEpoch()) return
        const row = [...document.querySelectorAll<HTMLElement>('[data-import-entry]')].find(el => el.dataset.importEntry === entryId)
        row?.querySelector<HTMLButtonElement>('[aria-label="歌曲操作"]')?.focus({preventScroll: true})
      })
    )
  }
  const toggleFavorite = async (track: Track) => {
    if (favoritePending.has(track.id)) return
    const previous = favoriteStateFor(track)
    if (!previous) {
      // Never silently write on a like: the shared dialog asks whether to
      // add to 我喜欢 only, a chosen playlist, or a brand-new playlist.
      beginFavorite({...track, liked: false}, `library:${track.id}`)
      return
    }
    setFavoriteOverrides(value => ({...value, [track.id]: false}))
    setFavoritePending(value => new Set(value).add(track.id))
    setFavoriteError('')
    try {
      const liked = await toggleStoredFavorite(track.id)
      setFavoriteOverrides(value => ({...value, [track.id]: liked}))
      confirmLiked(track.id, liked)
      updatePlayerTrack({...track, liked})
      await refresh()
      setFavoriteOverrides(value => {
        const copy = {...value}
        delete copy[track.id]
        return copy
      })
    } catch (cause) {
      setFavoriteOverrides(value => ({...value, [track.id]: previous}))
      confirmLiked(track.id, previous)
      setFavoriteError(`收藏失败，已恢复原状态：${commandErrorMessage(cause)}`)
    } finally {
      setFavoritePending(value => {
        const copy = new Set(value)
        copy.delete(track.id)
        return copy
      })
    }
  }
  return (
    <section className={`library-view${playlist ? '' : ' library-tab-content'}`}>
      <header>
        <div>
          <span className="eyebrow">YOUR COLLECTION</span>
          <h2>{playlist?.name || (recent ? '最近播放' : '音乐库收藏')}</h2>
          <p>{playlist ? `${playlist.trackCount} 首歌曲 · ${playlist.isSystem ? '默认歌单，点击红心即可收藏或取消喜欢。' : '本地歌单'}` : recent ? '按最近一次播放整理，播放历史不会自动加入收藏。' : '存放在这里的歌曲，可继续播放或整理；下载的文件不会因移除歌曲而删除。'}</p>
        </div>
      </header>

      <div className={playlist ? 'playlist-sticky-toolbar' : undefined}>
        {selection.selecting ? (
          <BatchTrackActions
            allowAutoMatch
            selection={selection}
            total={visibleTracks.length}
            removeTitle={playlist ? undefined : recent ? undefined : '从音乐库移除'}
            removeMessage={playlist || recent ? undefined : count => `从音乐库移除已选的 ${count} 首歌曲？会从收藏与所有歌单中移除；已下载的歌曲文件不受影响。`}
            onMatched={ids => {
              void duplicates.review(ids).catch(() => undefined)
            }}
            onDelete={recent ? selected => setHistoryDelete(selected) : undefined}
            onRemove={
              playlist
                ? async selected => {
                const epoch = accountEpoch()
                await removeTracksFromPlaylist(
                  playlist.id,
                  selected.map(track => track.id)
                )
                if (epoch !== accountEpoch()) return
                if (isFavorites) selected.forEach(track => { updatePlayerTrack({...track, liked: false}); confirmLiked(track.id, false) })
                await refresh()
                  }
                : async selected => {
                    const epoch = accountEpoch()
                    await removeSavedTracks(selected.map(track => track.id))
                    if (epoch !== accountEpoch()) return
                    selected.forEach(track => updatePlayerTrack({...track, liked: false}))
                    await refresh()
                  }
            }
          />
        ) : (
          <div className={`library-list-toolbar${compact ? ' library-list-toolbar-compact' : ''}${playingIndex >= 0 ? ' with-locate-current' : ''}`}>
            <div className="collection-actions">
              {!compact && (
                <button disabled={organizer.editing || !visibleTracks.length} onClick={selection.enter}>
                  多选
                </button>
              )}
              <button className="collection-primary" disabled={!visibleTracks.some(track => !offlineUnavailable(track, offline))} onClick={() => void playAll(visibleTracks)}>
                <Play size={16} />
                {filter.trim() ? '播放搜索结果' : '播放全部'}
              </button>
              {!compact && (
                <button disabled={!visibleTracks.length} onClick={() => playNext(visibleTracks)}>
                  <ListPlus size={16} />
                  下一首播放
                </button>
              )}
            </div>
            <div className="library-toolbar-icons">
              <LocateCurrentButton playingIndex={playingIndex} onLocate={locateCurrent} />
              {!recent && !organizer.editing && <ListSort entity={sortEntity} customOrder={editable} />}
              {editable && organizer.controls}
              <ListSearch query={filter} onChange={setFilter} count={visibleTracks.length} disabled={organizer.editing} />
              {playlist ? (
                <PlaylistMenu
                  playlist={playlist}
                  disabled={organizer.editing}
                  onRemoved={onPlaylistDeleted}
                  missingCount={imported.missing.length}
                  onRematch={imported.missing.length && onRematchImported ? () => onRematchImported(playlist) : undefined}
                  onFindDuplicates={editable ? () => duplicates.setOpen(true) : undefined}
                  listActions={
                    compact
                      ? {
                          select: selection.enter,
                          play: () => {
                            void playAll(visibleTracks)
                          },
                          playNext: () => playNext(visibleTracks),
                          disabled: !visibleTracks.length
                        }
                      : undefined
                  }
                />
              ) : (
                compact && (
                  <ActionMenu sheet label="列表操作">
                    {close => (
                      <>
                        <button
                          disabled={!visibleTracks.length}
                          onClick={() => {
                            close()
                            selection.enter()
                          }}
                        >
                          多选歌曲
                        </button>
                        <button
                          disabled={!visibleTracks.length}
                          onClick={() => {
                            close()
                            playNext(visibleTracks)
                          }}
                        >
                          <ListPlus size={16} />
                          下一首播放
                        </button>
                      </>
                    )}
                  </ActionMenu>
                )
              )}
            </div>
          </div>
        )}
      </div>
      {duplicates.count > 0 && (
        <button type="button" className="collection-flat-button playlist-duplicate-notice" disabled={organizer.editing} onClick={() => duplicates.setOpen(true)}>
          可能重复 · 查看 {duplicates.count} 组
        </button>
      )}

      {filter.trim() && !visibleTracks.length && Boolean(tracks.data?.length) && <p className="collection-empty">没有匹配的音乐</p>}
      {favoriteError && <p className="inline-error">{favoriteError}</p>}
      {deleteNotice &&
        createPortal(
          <button type="button" className="library-toast" aria-live="polite" onClick={() => setDeleteNotice('')}>
            {deleteNotice}
          </button>,
          document.body
        )}
      {organizer.error && (
        <p className="inline-error" role="alert">
          {organizer.error}
        </p>
      )}
      {organizer.hint}
      <div>
        {loadingTracks && <ListSkeleton label="正在读取歌曲" />}
        {tracks.isError && <LibraryEmpty title="资料库读取失败" detail={commandErrorMessage(tracks.error)} />}
        {trackRows?.length === 0 && (
          <LibraryEmpty
            title={isFavorites ? '还没有喜欢的歌曲' : playlist ? '歌单还是空的' : recent ? '还没有播放记录' : '还没有保存在这里的歌曲'}
            detail={isFavorites ? '点击歌曲旁的红心，或通过“加入歌单”添加到我喜欢。' : playlist ? '通过歌曲菜单把歌曲加入这里。' : recent ? '播放过的歌曲会出现在这里。' : '点击红心，或把歌曲加入歌单后，它会出现在这里。'}
          />
        )}
        {Boolean(trackRows?.length) && (
          <div className="library-grid" ref={grid} {...organizer.listProps}>
            {/*
              The selection box.

              Positioned in the scroller's coordinate space, so it tracks the rows
              while the list scrolls instead of drifting with the pointer. The
              transition is on the fade only: the box itself must follow the drag
              frame for frame, and animating its geometry would lag behind the
              pointer.
            */}
            {marquee.rect && (
              <div
                className="library-marquee"
                aria-hidden="true"
                style={{
                  transform: `translate3d(${marquee.rect.left}px, ${marquee.rect.top}px, 0)`,
                  width: `${marquee.rect.width}px`,
                  height: `${marquee.rect.height}px`
                }}
              />
            )}
            {rendered.rows.map((source, index) => {
              const track: Track = {...source, liked: favoriteStateFor(source)}
              const pending = isPendingImportTrack(track)
              const entry = imported.byTrack.get(track.id) ?? (pending ? track.importedEntry : undefined)
              const unavailable = offlineUnavailable(track, offline) && !pending
              const originalSong = track.titleOverridden ? undefined : entry?.song
              const pendingNotice = pending ? (importResolutionFailure(entry!.entryId) || entry?.message || '播放时自动匹配视频') : undefined
              // Playlist and favorites removal already belongs to TrackActions
              // (it owns the confirmation and knows the current playlist id).
              const removeTrack = recent
                ? {label: '删除播放记录', run: () => setHistoryDelete([track])}
                : playlist
                  ? undefined
                  : {label: '从音乐库移除', run: () => setSavedDelete([track])}
              const rowActions = {
                ...(editable ? {replaceVideo: () => (entry ? setReplacement(entry) : setReplaceTrack(track))} : {}),
                removeTrack
              }
              return (
                <article
                  className={selection.selecting ? `library-track selecting${selection.ids.has(track.id) ? ' selected' : ''}` : 'library-track playing-row'}
                  {...organizer.rowProps(track.id)}
                  data-track-id={track.id}
                  data-selected={selection.selecting && selection.ids.has(track.id) ? 'true' : undefined}
                  data-offline-unavailable={unavailable || undefined}
                  data-import-entry={entry?.entryId}
                  data-pending-import={pending || undefined}
                  data-current-row={currentId === track.id ? track.id : undefined}
                  key={track.id}
                  onDoubleClick={event => {
                    if (selection.selecting || unavailable || (event.target as Element).closest('button, a, input, label')) {
                      return
                    }
                    void play(visibleTracks, track.id)
                  }}
                  onContextMenu={event => {
                    if (organizer.editing) return
                    /*
                      Right-click inside a multi-selection acts on the selection,
                      not just the row under the cursor. The row is still passed as
                      the single target, so commands that only make sense for one
                      track keep working.
                    */
                    const selected = selection.selected
                    showTrackMenu(
                      event,
                      track,
                      playlist?.id,
                      visibleTracks,
                      // The row knows whether it is on disk, so the menu does not
                      // offer to download something that already is.
                      {...rowActions, downloaded: downloadedIds.has(track.id)},
                      selected.length > 1 ? selected : undefined
                    )
                  }}
                >
                  {selection.selecting ? (
                    <label className="library-art-select">
                      <input className="track-select" type="checkbox" aria-label={`选择 ${track.title}`} checked={selection.ids.has(track.id)} onClick={event => event.stopPropagation()} onChange={() => selection.toggle(track.id)} />
                      <span className="library-art">{originalSong?.coverUrl || track.coverUrl ? <Artwork variant="thumbnail" src={originalSong?.coverUrl || track.coverUrl} adaptAspect /> : <span className={`tone-${index % 4}`} />}</span>
                    </label>
                  ) : (
                    <button className="library-art" disabled={unavailable} onClick={() => void play(visibleTracks, track.id)} aria-label={`播放 ${track.title}`}>
                      {originalSong?.coverUrl || track.coverUrl ? <Artwork variant="thumbnail" src={originalSong?.coverUrl || track.coverUrl} adaptAspect /> : <span className={`tone-${index % 4}`} />}
                      <i>
                        <Play fill="currentColor" />
                      </i>
                      {currentId === track.id && <PlayingMark />}
                    </button>
                  )}
                  <div
                    className="library-copy"
                    data-selection-target={selection.selecting ? 'true' : undefined}
                    data-playback-space-pointer={(!selection.selecting && !unavailable) || undefined}
                    role={selection.selecting ? undefined : 'button'}
                    aria-current={currentId === track.id ? 'true' : undefined}
                    aria-disabled={(!selection.selecting && unavailable) || undefined}
                    tabIndex={selection.selecting || unavailable ? undefined : 0}
                    onClick={() => {
                      if (selection.selecting) selection.toggle(track.id)
                      else if (!unavailable) void play(visibleTracks, track.id)
                    }}
                    onKeyDown={event => {
                      if (!selection.selecting && !unavailable && (event.key === 'Enter' || event.key === ' ')) {
                        event.preventDefault()
                        void play(visibleTracks, track.id)
                      }
                    }}
                  >
                    <strong>{playlistTrackTitle(track, entry?.song)}</strong>
                    <small>
                      {originalSong ? originalSong.artists.join(' / ') || '歌手未知' : trackSubtitle(track)}
                      {originalSong?.album || track.album ? ` · ${originalSong?.album || track.album}` : ''}
                    </small>
                    {pending && <em className="import-pending-hint">{pendingNotice}</em>}
                  </div>
                  <span className="library-duration">{formatTrackDuration(track.durationSeconds)}</span>
                  {!selection.selecting && (
                    <div className="library-track-actions">
                      {/*
                        Every row that can change its video keeps this shortcut.
                        It opens the replacement dialog directly; the result of an
                        automatic match can be checked again after a manual choice
                        without hunting inside the ellipsis menu.
                      */}
                      {entry && editable && (
                        <button
                          className="icon-action import-unverified"
                          onClick={() => setReplacement(entry)}
                          title="更换视频"
                          aria-label={`更换「${playlistTrackTitle(track, entry?.song)}」的视频`}
                        >
                          <Search size={17} />
                        </button>
                      )}
                      <button className={favoriteStateFor(track) ? 'icon-action liked' : 'icon-action'} aria-busy={favoritePending.has(track.id) || Boolean(useFavoriteIntent.getState().pendingKeys[`library:${track.id}`])} aria-pressed={Boolean(favoriteStateFor(track))} onClick={() => void toggleFavorite(track)} aria-label={favoriteStateFor(track) ? '取消喜欢' : '喜欢'}>
                        <Heart size={17} fill={favoriteStateFor(track) ? 'currentColor' : 'none'} />
                      </button>
                      {organizer.handle(track.id, 'icon-action') ?? <TrackMenuButton track={track} playlistId={playlist?.id} tracks={visibleTracks} actions={rowActions} />}
                    </div>
                  )}
                </article>
              )
            })}
            {rendered.manualMore ? (
              <div className="library-load-more" ref={rendered.tail}>
                <button type="button" className="collection-flat-button" onClick={rendered.manualMore}>
                  加载更多
                </button>
              </div>
            ) : (
              rendered.more && <div ref={rendered.tail} className="list-render-tail" aria-hidden="true" />
            )}
          </div>
        )}
      </div>
      {active && playlist && !organizer.editing && <ListBackToTop key={playlist.id} />}
      {replacement && imported.data && <ReplacementDialog entry={replacement} session={imported.data.session} currentTrack={tracks.data?.find(t => t.id === replacement.trackId)} onSaved={replaced} onClose={() => setReplacement(undefined)} />}
      {replaceTrack && playlist && (
        <ReplacementDialog
          playlistId={playlist.id}
          currentTrack={replaceTrack}
          onSaved={() => {
            setReplaceTrack(undefined)
            void refresh()
          }}
          onClose={() => setReplaceTrack(undefined)}
        />
      )}
      {duplicates.open && active && playlist && (
        <PlaylistDuplicateReview
          playlistId={playlist.id}
          hidden={lyricsPresent}
          onPreviewLyrics={onPreviewLyrics}
          onClose={() => duplicates.setOpen(false)}
          onRemoved={() => {
            duplicates.clear()
            void refresh()
          }}
        />
      )}
      {savedDelete && active && !playlist && !recent && (
        <ConfirmRemovalDialog
          title="从音乐库移除"
          confirmLabel="移除歌曲"
          onClose={() => setSavedDelete(undefined)}
          onConfirm={current => removeSaved(savedDelete, current)}
        >
          从音乐库移除已选的 {savedDelete.length} 首歌曲？会从收藏与所有歌单中移除；已下载的歌曲文件不受影响。
        </ConfirmRemovalDialog>
      )}
      {historyDelete && active && !playlist && (
        <HistoryDeleteDialog
          tracks={historyDelete}
          onClose={() => setHistoryDelete(undefined)}
          onDeleted={() => {
            setHistoryDelete(undefined)
            selection.exit()
            setDeleteNotice(`已删除 ${historyDelete.length} 首歌曲的播放记录`)
            void refresh()
          }}
        />
      )}
    </section>
  )
}

function LibraryEmpty({title, detail}: {readonly title: string; readonly detail: string}) {
  return (
    <div className="library-empty">
      <span>
        <Library />
      </span>
      <h3>{title}</h3>
      <p>{detail}</p>
    </div>
  )
}

export {MetadataDialog} from './MetadataDialog'
export {PlaylistPicker} from './PlaylistPicker'
