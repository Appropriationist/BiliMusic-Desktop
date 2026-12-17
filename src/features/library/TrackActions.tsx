import {ConfirmRemovalDialog} from '../../shared/ConfirmRemovalDialog'
import {VideoDescriptionBody, videoDescriptionBvid} from '../video/VideoDescription'
import {CollectionDialog} from '../../shared/CollectionDialog'
import {useOverlayDismiss} from '../../shared/useOverlayDismiss'
import {offlineUnavailable, useOfflinePlayback} from '../player/offlinePlayback'
import {HideAction} from '../../shared/VisibilityControls'
import {useVisibilityRules} from '../../services/contentVisibility'
import {accountQueryKey} from '../../services/queryKeys'
import {useQueryClient} from '@tanstack/react-query'
import {ExtensionCommands} from '../plugins/Contributions'
import {Captions, Download, FileText, FolderPlus, ListMusic, ListVideo, Pencil, Play, RefreshCw, Trash2} from '../../shared/icons'
import {useEffect, useLayoutEffect, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import type {Track} from '../../domain/track'
import {accountEpoch} from '../../services/accountScope'
import {commandErrorMessage, FAVORITES_PLAYLIST_ID, removeTrackFromPlaylist, saveLibraryTrack} from '../../services/desktopApi'
import {DownloadDialogHost} from '../downloads/DownloadDialog'
import {chooseDownload} from '../downloads/downloadRequest'
import {downloadSelectionMessage, prepareDownloadSelection} from '../downloads/downloadSelection'
import {TrackLyricsDialog} from '../lyrics/TrackLyricsDialog'
import {usePlayerStore} from '../player/playerStore'
import {MetadataDialog} from './MetadataDialog'
import {PlaylistPicker} from './PlaylistPicker'
import {FavoriteDestinationDialog} from './FavoriteDestinationDialog'
import {clearFavoritePending, confirmLiked, useFavoriteIntent} from './favoriteIntent'
import {prepareEditableTrack} from './editableTrack'
import {chooseTrackPlaylist, useTrackActions} from './trackActionStore'
import {isPendingImportTrack} from '../../domain/importedPending'

export {PlaylistButton, TrackMenuButton} from './TrackMenuButton'
export function TrackActionsHost() {
  const offline = useOfflinePlayback()
  const {menu, adding} = useTrackActions()
  const favorite = useFavoriteIntent(state => state.pending)
  const finishFavorite = (liked: boolean) => {
    if (!favorite || favorite.track.liked) return
    // Only a liking that went through FavoriteDestinationDialog reports true;
    // that dialog already wrote the playlist and the favorites row.
    if (liked) {
      useFavoriteIntent.setState(state => ({liked: {...state.liked, [favorite.track.id]: true}}))
    }
    clearFavoritePending(favorite.pendingKey)
  }
  const cancelFavorite = () => {
    if (favorite) clearFavoritePending(favorite.pendingKey)
  }
  const visibilityRules = useVisibilityRules()
  const [editing, setEditing] = useState<Track | null>(null)
  const [description, setDescription] = useState<{bvid: string; title: string} | null>(null)
  const bvid = menu ? videoDescriptionBvid(menu.track.source) : undefined
  const pendingImport = menu ? isPendingImportTrack(menu.track) : false
  const [matching, setMatching] = useState<Track | null>(null)
  const [error, setError] = useState('')
  const [removal, setRemoval] = useState<{playlistId: string; track: Track}>()
  const element = useRef<HTMLDivElement>(null)
  const menuLayer = useRef<HTMLDivElement>(null)
  const editRequest = useRef(0)
  const client = useQueryClient()
  useEffect(() => {
    const clear = () => {
      ++editRequest.current
      useTrackActions.setState({menu: null, adding: null})
      setEditing(null)
      setRemoval(undefined)
      setMatching(null)
      setDescription(null)
    }
    window.addEventListener('bilimusic-account-changing', clear)
    return () => {
      ++editRequest.current
      window.removeEventListener('bilimusic-account-changing', clear)
    }
  }, [])
  const closeMenu = () => useTrackActions.setState({menu: null})
  useOverlayDismiss(menuLayer, Boolean(menu), closeMenu, true)
  useLayoutEffect(() => {
    const panel = element.current
    if (!panel || !menu) return
    const previous = document.activeElement
    const viewport = window.visualViewport
    const place = () => {
      const left = viewport?.offsetLeft ?? 0
      const top = viewport?.offsetTop ?? 0
      const width = viewport?.width ?? window.innerWidth
      const height = viewport?.height ?? window.innerHeight
      panel.style.left = `${Math.max(left + 8, Math.min(menu.x, left + width - panel.offsetWidth - 8))}px`
      panel.style.top = `${Math.max(top + 8, Math.min(menu.y, top + height - panel.offsetHeight - 8))}px`
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(panel)
    viewport?.addEventListener('resize', place)
    viewport?.addEventListener('scroll', place)
    window.addEventListener('resize', place)
    panel.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({preventScroll: true})
    return () => {
      observer.disconnect()
      viewport?.removeEventListener('resize', place)
      viewport?.removeEventListener('scroll', place)
      window.removeEventListener('resize', place)
      if (previous instanceof HTMLElement && previous.isConnected && !previous.closest('[inert]')) previous.focus({preventScroll: true})
    }
  }, [menu])
  const refresh = () => {
    void client.invalidateQueries({queryKey: accountQueryKey('library')})
    void client.invalidateQueries({queryKey: accountQueryKey('home-recent')})
    void client.invalidateQueries({queryKey: accountQueryKey('playlists')})
  }
  const edit = async (track: Track, lyrics = false, requireSingle = false) => {
    const epoch = accountEpoch(),
      request = ++editRequest.current
    const current = () => epoch === accountEpoch() && request === editRequest.current
    useTrackActions.setState({menu: null})
    try {
      const saved = requireSingle ? await prepareEditableTrack(track, current) : await saveLibraryTrack(track)
      if (saved && current()) (lyrics ? setMatching : setEditing)(saved)
    } catch (cause) {
      if (current()) setError(commandErrorMessage(cause))
    }
  }
  const download = async (track: Track, scope: string | undefined, allParts: boolean) => {
    closeMenu()
    if (!allParts) {
      chooseDownload([track])
      return
    }
    const epoch = accountEpoch()
    try {
      const result = await prepareDownloadSelection([track], scope)
      if (!result || epoch !== accountEpoch()) return
      chooseDownload(result.tracks)
      const message = downloadSelectionMessage(result.failed, result.tracks.length)
      if (message) setError(message)
    } catch (cause) {
      if (epoch === accountEpoch()) setError(commandErrorMessage(cause))
    }
  }
  return createPortal(
    <>
      {menu && (
        <div className="track-menu-layer" ref={menuLayer}>
          <div
            className="track-menu-scrim"
            role="presentation"
            onClick={event => {
              event.stopPropagation()
              closeMenu()
            }}
          />
          <div
            ref={element}
            className="track-context-menu"
            role="menu"
            aria-label="歌曲操作"
            tabIndex={-1}
            onContextMenu={event => event.preventDefault()}
            onKeyDown={event => {
              if (!['ArrowDown', 'ArrowUp'].includes(event.key)) {
                return
              }
              event.preventDefault()
              const buttons = [...element.current!.querySelectorAll('button')]
              const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
              buttons[(index + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus()
            }}
          >
            {/*
              A multi-selection gets its own menu, in the shape a file manager
              uses: a heading that says how many, then the commands that apply to
              all of them. Single-row-only commands (edit lyrics, replace video)
              are absent here on purpose — offering them for 20 rows would do
              nothing, or the wrong thing 20 times.
            */}
            {menu.selection ? (
              <>
                <small>已选中 {menu.selection.length} 首</small>
                <button
                  role="menuitem"
                  onClick={() => {
                    closeMenu()
                    void usePlayerStore
                      .getState()
                      .playFromList(menu.selection!, menu.selection![0]?.id ?? menu.track.id)
                  }}
                >
                  <Play size={15} />
                  播放选中的 {menu.selection.length} 首
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    closeMenu()
                    usePlayerStore.getState().playNext(menu.selection!)
                  }}
                >
                  <ListMusic size={15} />
                  设为下一首播放
                </button>
                <button
                  role="menuitem"
                  disabled={menu.selection.every(isPendingImportTrack)}
                  onClick={() => {
                    closeMenu()
                    chooseTrackPlaylist(menu.selection!)
                  }}
                >
                  <FolderPlus size={15} />
                  收藏到歌单…
                </button>
                {menu.selection.some(track => track.source.provider === 'bilibili' && !isPendingImportTrack(track)) && (
                  <button
                    role="menuitem"
                    onClick={() => {
                      closeMenu()
                      chooseDownload(menu.selection!.filter(track => track.source.provider === 'bilibili' && !isPendingImportTrack(track)))
                    }}
                  >
                    <Download size={15} />
                    下载选中的歌曲
                  </button>
                )}
                <button
                  role="menuitem"
                  className="danger"
                  onClick={() => {
                    closeMenu()
                    /*
                      Removal stays with the list, which knows whether these rows are
                      the library, a playlist or history and already owns the
                      confirmation. The event only says "delete these" — the same
                      command the toolbar's button issues.
                    */
                    window.dispatchEvent(new CustomEvent('bilimusic-remove-tracks', {detail: menu.selection}))
                  }}
                >
                  <Trash2 size={15} />
                  删除选中的 {menu.selection.length} 首
                </button>
              </>
            ) : (
              <>
            <small>{menu.track.title}</small>
            {!menu.playlistId && (
              <button
                role="menuitem"
                disabled={offlineUnavailable(menu.track, offline) || Boolean(menu.linkedVideo && menu.track.sourceExpired && !offline.offline)}
                onClick={() => {
                  if (menu.play) {
                    menu.play()
                  } else {
                    void (menu.tracks ? usePlayerStore.getState().playFromList(menu.tracks, menu.track.id) : usePlayerStore.getState().play(menu.track))
                  }
                  useTrackActions.setState({menu: null})
                }}
              >
                <Play size={15} />
                播放
              </button>
            )}
            {menu.openParts && (
              <button
                role="menuitem"
                onClick={() => {
                  useTrackActions.setState({menu: null})
                  menu.openParts?.()
                }}
              >
                <ListVideo size={15} />
                {menu.linkedVideo ? '查看分 P' : '查看选集'}
              </button>
            )}
            {menu.replaceVideo && (
              <button
                role="menuitem"
                onClick={() => {
                  const replace = menu.replaceVideo
                  useTrackActions.setState({menu: null})
                  replace?.()
                }}
              >
                <RefreshCw size={15} />
                更换视频
              </button>
            )}
            <button
              role="menuitem"
              disabled={offlineUnavailable(menu.track, offline) || Boolean(menu.linkedVideo && menu.track.sourceExpired && !offline.offline)}
              onClick={() => {
                if (menu.playNext) {
                  menu.playNext()
                } else {
                  usePlayerStore.getState().playNext([menu.track])
                }
                useTrackActions.setState({menu: null})
              }}
            >
              <ListMusic size={15} />
              下一首播放
            </button>
            {bvid && !menu.playlistId && (
              <button
                role="menuitem"
                onClick={() => {
                  setDescription({bvid, title: menu.track.videoTitle || menu.track.title})
                  closeMenu()
                }}
              >
                <FileText size={15} />
                查看简介
              </button>
            )}
            {menu.visibilityScope && <HideAction track={menu.track} scope={menu.visibilityScope} rules={visibilityRules} onDone={() => useTrackActions.setState({menu: null})} />}
            <ExtensionCommands placement="track.context" menu onInvoke={closeMenu} getSelection={() => ({tracks: [menu.track]})} />
            <button role="menuitem" disabled={pendingImport} onClick={() => chooseTrackPlaylist([menu.track])}>
              <FolderPlus size={15} />
              收藏到歌单…
            </button>
            {/*
              No download entry for a track that is already downloaded, and none for
              a non-Bilibili source. The row in the downloads list is the download
              itself; offering to download it again is a menu that does not know
              where it was opened from.
            */}
            {!pendingImport && menu.track.source.provider === 'bilibili' && !menu.downloaded && (
              <button role="menuitem" disabled={Boolean(menu.linkedVideo && menu.track.sourceExpired)} onClick={() => void download(menu.track, menu.visibilityScope, Boolean(menu.linkedVideo))}>
                <Download size={15} />
                下载歌曲
              </button>
            )}
            {!pendingImport && !menu.linkedVideo?.multipart && (
              <button role="menuitem" disabled={Boolean(menu.linkedVideo && menu.track.sourceExpired)} onClick={() => void edit(menu.track, false, Boolean(menu.linkedVideo))}>
                <Pencil size={15} />
                编辑歌曲信息
              </button>
            )}
            {!pendingImport && menu.editLyrics && !menu.linkedVideo?.multipart && (
              <button role="menuitem" disabled={menu.track.sourceExpired} onClick={() => void edit(menu.track, true, Boolean(menu.linkedVideo))}>
                <Captions size={15} />
                匹配或更换歌词
              </button>
            )}
            {menu.linkedVideo && (
              <button
                role="menuitem"
                onClick={() => {
                  closeMenu()
                  menu.linkedVideo?.onRemove()
                }}
              >
                <Trash2 size={15} />从 B 站收藏夹移除
              </button>
            )}
            {menu.playlistId && menu.playlistId !== FAVORITES_PLAYLIST_ID && (
              <button
                role="menuitem"
                onClick={() => {
                  setRemoval({playlistId: menu.playlistId!, track: menu.track})
                  closeMenu()
                }}
              >
                <Trash2 size={15} />
                从当前歌单移除
              </button>
            )}
            {menu.playlistId === FAVORITES_PLAYLIST_ID && (
              <button
                role="menuitem"
                className="danger"
                onClick={() => {
                  closeMenu()
                  setRemoval({playlistId: FAVORITES_PLAYLIST_ID, track: menu.track})
                }}
              >
                <Trash2 size={15} />
                从我喜欢移除
              </button>
            )}
            {menu.removeTrack && (
              <button
                role="menuitem"
                className="danger"
                disabled={Boolean(menu.removeTrack?.unavailable)}
                onClick={() => {
                  const remove = menu.removeTrack
                  closeMenu()
                  remove?.run()
                }}
              >
                <Trash2 size={15} />
                {menu.removeTrack.label}
              </button>
            )}
              </>
            )}
          </div>
        </div>
      )}
      {removal && (
        <ConfirmRemovalDialog
          title="从当前歌单移除"
          confirmLabel="移除歌曲"
          onClose={() => setRemoval(undefined)}
          onConfirm={async current => {
            await removeTrackFromPlaylist(removal.playlistId, removal.track.id)
            if (removal.playlistId === FAVORITES_PLAYLIST_ID) {
              usePlayerStore.getState().updateTrack({...removal.track, liked: false})
              confirmLiked(removal.track.id, false)
            }
            if (current()) refresh()
          }}
        >
          {removal.playlistId === FAVORITES_PLAYLIST_ID
            ? `不再喜欢「${removal.track.displayTitle || removal.track.title}」？它会从「我喜欢」中移除，已下载的文件不受影响。`
            : `从当前歌单移除「${removal.track.displayTitle || removal.track.title}」？已下载的文件不受影响。`}
        </ConfirmRemovalDialog>
      )}
      <DownloadDialogHost />
      {adding && <PlaylistPicker selection={adding} onClose={() => useTrackActions.setState({adding: null})} />}
      {favorite && favorite.track.liked === false && <FavoriteDestinationDialog key={favorite.track.id} track={favorite.track} onDone={finishFavorite} onCancel={cancelFavorite} />}
      {editing && (
        <MetadataDialog
          track={editing}
          onClose={() => setEditing(null)}
          onSaved={track => {
            usePlayerStore.getState().updateTrack(track)
            setEditing(null)
            refresh()
          }}
        />
      )}
      {description && (
        <CollectionDialog title="视频简介" className="video-description-dialog" onClose={() => setDescription(null)} mobileSheet>
          <VideoDescriptionBody bvid={description.bvid} title={description.title} />
        </CollectionDialog>
      )}
      {matching && <TrackLyricsDialog key={matching.id} track={matching} onClose={() => setMatching(null)} />}
      {error && (
        <button className="library-toast" aria-live="assertive" onClick={() => setError('')}>
          {error}
        </button>
      )}
    </>,
    document.body
  )
}
