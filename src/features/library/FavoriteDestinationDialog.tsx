import {useEffect, useRef, useState} from 'react'
import {useQuery, useQueryClient} from '@tanstack/react-query'
import {Check, Heart, ListPlus, LoaderCircle, X} from '../../shared/icons'
import {CollectionDialog} from '../../shared/CollectionDialog'
import type {Playlist} from '../../domain/library'
import type {Track} from '../../domain/track'
import {accountEpoch} from '../../services/accountScope'
import {accountQueryKey} from '../../services/queryKeys'
import {
  addTracksToPlaylist,
  changeLinkedVideo,
  commandErrorMessage,
  createPlaylist,
  FAVORITES_PLAYLIST_ID,
  getVideoParts,
  listPlaylists,
  saveLibraryTrack,
  toggleStoredFavorite
} from '../../services/desktopApi'
import {linkedFolderKey} from '../../services/linkedFolders'
import {isPendingImportTrack} from '../../domain/importedPending'
import {usePlayerStore} from '../player/playerStore'
import './favorite-destination.css'

type Choice = 'favorites' | 'saved' | string

/**
 * Keep player instances in step with the library after a favourite is saved.
 * The whole queue row is updated (not just `current`) so switching songs later
 * does not resurrect a stale unliked icon.
 */
function syncLiked(track: Track, liked: boolean) {
  usePlayerStore.getState().updateTrack({...track, liked})
}

export type FavoriteDestination = {
  readonly track: Track
  /** True only after a confirmed change; null means the person dismissed without choosing. */
  readonly onDone: (liked: boolean) => void
  /** Cancel returns the previous heart state, because nothing was written yet. */
  readonly onCancel: () => void
}

/**
 * One shared "what happens when I press the heart?" dialog.
 *
 * Before this every surface had its own silent one-click toggle: the desktop
 * dock, Windows library rows, phone rows and the car player each wrote to a
 * different place with no feedback. Pressing a heart to *like* a song now
 * offers the three things a person actually means:
 *
 *   - 仅喜欢: heart it and add it to the default 「我喜欢」 playlist (exactly
 *     the old behaviour, the fast path);
 *   - an existing personal playlist: save it there, which also puts it in
 *     「我喜欢」 (a liked song must be reachable from the heart);
 *   - 新建歌单: create it and put the song in it in one step.
 *
 * Un-liking is still one click — taking a song out of 「我喜欢」 is a direct,
 * reversible removal with the existing removal dialogs elsewhere.
 *
 * The dialog is the only owner of the write. Surfaces call it; it never asks
 * each surface to re-implement playlist listing, creation or part-capability
 * rules. The playlist capability check matches PlaylistPicker: a linked
 * Bilibili folder only accepts single-part uploads, local playlists accept any
 * resolved track, and a multi-P video that is only a placeholder waits for its
 * parts to be resolved first.
 */
export function FavoriteDestinationDialog({track, onDone, onCancel}: FavoriteDestination) {
  const client = useQueryClient()
  const epoch = useRef(accountEpoch()).current
  const playlists = useQuery({queryKey: accountQueryKey('playlists'), queryFn: listPlaylists})
  const [page, setPage] = useState<'choose' | 'create'>('choose')
  const [name, setName] = useState(() => defaultPlaylistName(track, playlists.data || []))
  const [added, setAdded] = useState<{playlist: string; liked: boolean; name: string} | null>(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  useEffect(() => {
    if (page === 'create' && input.current) input.current.focus({preventScroll: true})
  }, [page])

  const refresh = async () => {
    await Promise.all(['playlists', 'library', 'home-recent'].map(key => client.invalidateQueries({queryKey: accountQueryKey(key)})))
  }
  const current = () => alive.current && epoch === accountEpoch()
  const commitLiked = async (value: boolean, saved: Track) => {
    // `saved` is the row as stored; its `liked` flag is the authoritative start
    // state (the queue copy can be stale, or unliked while a save already ran).
    if (saved.liked === value) {
      syncLiked(saved, value)
      return value
    }
    const result = await toggleStoredFavorite(saved.id)
    if (!current()) return result
    syncLiked(saved, result)
    return result
  }

  /** Resolve a pending multi-P placeholder before it can be stored as a liked song. */
  const prepare = async (): Promise<{saved: Track} | null> => {
    if (isPendingImportTrack(track)) {
      setError('这首歌是待匹配的导入条目，请先在歌曲菜单中选择版本后再收藏。')
      return null
    }
    if (!track.resolveParts && track.source.provider === 'bilibili' && track.source.cid <= 0) {
      setNotice('正在读取视频分 P…')
      const detail = await getVideoParts(track.source.bvid)
      if (!current()) return null
      if (detail.parts.length > 1) {
        setNotice('这是多 P 视频，请回到列表点开对应分 P 后再加入歌单。')
        return null
      }
      setNotice('')
    }
    setNotice('正在保存到音乐库…')
    const saved = await saveLibraryTrack(track)
    if (!current()) return null
    return {saved}
  }

  const finish = async (choice: Choice, playlistName?: string) => {
    if (pending) return
    setPending(true)
    setError('')
    try {
      const prepared = await prepare()
      if (!prepared) return
      const {saved} = prepared
      setNotice('正在保存…')
      if (choice === 'favorites') {
        const liked = await commitLiked(true, saved)
        if (!current()) return
        await refresh()
        setAdded({playlist: FAVORITES_PLAYLIST_ID, liked, name: '我喜欢'})
        return
      }
      let id = choice
      let targetName = playlistName || ''
      if (choice === 'saved') {
        const created = await createPlaylist(name.trim() || defaultPlaylistName(track, playlists.data || []))
        if (!current()) return
        id = created.id
        targetName = created.name
        await client.invalidateQueries({queryKey: accountQueryKey('playlists')})
      }
      if (!id || id === FAVORITES_PLAYLIST_ID) {
        const liked = await commitLiked(true, saved)
        if (!current()) return
        await refresh()
        setAdded({playlist: FAVORITES_PLAYLIST_ID, liked, name: '我喜欢'})
        return
      }
      const target = playlists.data?.find(playlist => playlist.id === id)
      if (target?.biliFolderId) {
        // A linked Bilibili favourite folder accepts a video, not a local
        // playlist row; use the same native change path as PlaylistPicker.
        const updated = await changeLinkedVideo(target.biliFolderId, saved.source.bvid, true)
        if (!current()) return
        client.setQueryData(linkedFolderKey(target.biliFolderId), updated)
      } else {
        await addTracksToPlaylist(id, [saved.id])
        if (!current()) return
      }
      // Hearting from here also means "喜欢": a song put in a custom playlist
      // must still appear under 我喜欢 so the heart stays truthful.
      const liked = await commitLiked(true, saved)
      if (!current()) return
      await refresh()
      setAdded({playlist: id, liked, name: targetName || target?.name || '歌单'})
    } catch (cause) {
      if (current()) {
        setNotice('')
        setError(`收藏没有完成：${commandErrorMessage(cause)}`)
      }
    } finally {
      if (current()) setPending(false)
    }
  }

  if (added) {
    return (
      <CollectionDialog title="收藏成功" onClose={() => onDone(added.liked)} className="favorite-destination-dialog" mobileSheet>
        <div className="favorite-outcome" role="status">
          <span className="favorite-outcome-art" aria-hidden="true">
            <Heart size={26} fill="currentColor" />
          </span>
          <strong>{added.playlist === FAVORITES_PLAYLIST_ID ? '已添加到「我喜欢」' : `已喜欢，并加入「${added.name}」`}</strong>
          <p>
            {added.playlist === FAVORITES_PLAYLIST_ID
              ? '红心已点亮。这首歌已进入音乐库的歌单，下次想取消喜欢，再点一次红心即可。'
              : '红心已点亮。在音乐库 → 歌单里可以随时找到它；在「我喜欢」里也能看到这首歌。'}
          </p>
        </div>
        <footer className="favorite-dialog-footer">
          <button type="button" className="ui-btn ui-btn-primary" onClick={() => onDone(added.liked)}>
            <Check size={16} />
            好的
          </button>
        </footer>
      </CollectionDialog>
    )
  }

  const lists = (playlists.data || []).filter(playlist => playlist.id !== FAVORITES_PLAYLIST_ID && !playlist.biliFolderId)
  const folders = (playlists.data || []).filter(playlist => playlist.id !== FAVORITES_PLAYLIST_ID && playlist.biliFolderId)
  const canLinked = track.source.provider === 'bilibili' && (track.partCount ?? 0) <= 1 && !track.resolveParts
  const close = () => {
    if (!pending) onCancel()
  }

  return (
    <CollectionDialog title="喜欢这首歌" onClose={close} canClose={() => !pending} className="favorite-destination-dialog" mobileSheet>
      <div className="favorite-destination">
        <p className="favorite-destination-lead">
          <Heart size={17} fill="currentColor" />
          <span>
            <strong>{track.displayTitle || track.title}</strong>
            <small>想把它留在哪里？</small>
          </span>
        </p>
        <div className="favorite-options">
          <button type="button" className="favorite-option" disabled={pending} onClick={() => void finish('favorites')}>
            <span className="favorite-option-art" aria-hidden="true">
              <Heart size={19} fill="currentColor" />
            </span>
            <span className="favorite-option-copy">
              <strong>仅喜欢</strong>
              <small>加入默认歌单「我喜欢」，之后可在音乐库找到。</small>
            </span>
          </button>
          {page === 'choose' ? (
            <>
              <button type="button" className="favorite-option" disabled={pending} onClick={() => setPage('create')}>
                <span className="favorite-option-art" aria-hidden="true">
                  <ListPlus size={19} />
                </span>
                <span className="favorite-option-copy">
                  <strong>新建歌单并加入</strong>
                  <small>起个名字，把这首歌作为第一首，同时点亮红心。</small>
                </span>
              </button>
              {(lists.length > 0 || (canLinked && folders.length > 0)) && (
                <div className="favorite-existing">
                  <p>加入已有歌单</p>
                  {lists.map(playlist => (
                    <button key={playlist.id} type="button" className="favorite-option favorite-option-compact" disabled={pending} onClick={() => void finish(playlist.id)}>
                      <span className="favorite-option-art" aria-hidden="true">
                        <Heart size={16} />
                      </span>
                      <span className="favorite-option-copy">
                        <strong>{playlist.name}</strong>
                        <small>{playlist.trackCount} 首 · 同时喜欢这首歌</small>
                      </span>
                    </button>
                  ))}
                  {canLinked &&
                    folders.map(folder => (
                      <button key={folder.id} type="button" className="favorite-option favorite-option-compact" disabled={pending} onClick={() => void finish(folder.id)}>
                        <span className="favorite-option-art" aria-hidden="true">
                          <ListPlus size={16} />
                        </span>
                        <span className="favorite-option-copy">
                          <strong>{folder.name}</strong>
                          <small>B 站同步收藏夹 · 同时喜欢这首歌</small>
                        </span>
                      </button>
                    ))}
                </div>
              )}
            </>
          ) : (
            <form
              className="favorite-create-form"
              onSubmit={event => {
                event.preventDefault()
                if (pending || !name.trim()) return
                void finish('saved', name.trim())
              }}
            >
              <label htmlFor={`favorite-new-name-${track.id}`}>新歌单名称</label>
              <input
                ref={input}
                id={`favorite-new-name-${track.id}`}
                value={name}
                maxLength={80}
                disabled={pending}
                placeholder="给这个歌单起个名字"
                onChange={event => setName(event.target.value)}
              />
              <div className="favorite-create-actions">
                <button type="button" className="ui-btn ui-btn-ghost" disabled={pending} onClick={() => setPage('choose')}>
                  返回
                </button>
                <button type="submit" className="ui-btn ui-btn-primary" disabled={pending || !name.trim()}>
                  {pending ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />}
                  创建并喜欢
                </button>
              </div>
            </form>
          )}
        </div>
        {(notice || pending) && (
          <p className="favorite-destination-status" role="status">
            {pending && <LoaderCircle size={15} className="spin" />}
            {pending ? '正在保存…' : notice}
          </p>
        )}
        {error && (
          <p className="favorite-destination-error" role="alert">
            {error}
          </p>
        )}
        {!added && (
          <footer className="favorite-dialog-footer">
            <button type="button" className="ui-btn ui-btn-ghost" disabled={pending} onClick={close}>
              <X size={16} />
              取消
            </button>
          </footer>
        )}
      </div>
    </CollectionDialog>
  )
}

/** A sensible first name for a new playlist created while liking one song. */
export function defaultPlaylistName(track: Track, existing: readonly Playlist[]): string {
  const plain = (track.displayTitle || track.videoTitle || track.title || '我的歌单').replace(/\s+/g, ' ').trim().slice(0, 40) || '我的歌单'
  const base = `${plain} 的歌单`.slice(0, 80)
  const names = new Set(existing.map(item => item.name))
  if (!names.has(base)) return base
  for (let index = 2; index < 100; index++) {
    const candidate = `${base} ${index}`.slice(0, 80)
    if (!names.has(candidate)) return candidate
  }
  return `${plain.slice(0, 60)} 的歌单 ${existing.length + 1}`.slice(0, 80)
}
