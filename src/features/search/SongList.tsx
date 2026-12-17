/**
 * Song search: a paged list of songs, and a version page behind each row.
 *
 * Two separate backend calls, matching two separate questions:
 *
 * * the list asks the catalogue, so paging is cheap and a singer with hundreds of
 *   songs can be walked page by page;
 * * the version page asks Bilibili for that one song, so the upload list is about
 *   the song and not about the search.
 *
 * Doing both in one call was the previous design, and it made every row carry a
 * version list: three releases of one song showed three identical lists, and a
 * singer's results stopped at a dozen because each row cost a Bilibili search.
 */
import {useInfiniteQuery, useQuery, useQueryClient} from '@tanstack/react-query'
import {useEffect, useMemo, useRef, useState} from 'react'
import {
  ArrowLeft,
  Check,
  ChevronRight,
  CircleAlert,
  Download,
  ListPlus,
  LoaderCircle,
  MoreHorizontal,
  Play,
  Plus,
  RefreshCw,
  SearchX,
  Square,
  SquareCheck,
  UserRound,
  X
} from '../../shared/icons'
import {Artwork} from '../../shared/Artwork'
import {LoadMore} from '../../shared/LoadMore'
import {accountQueryKey} from '../../services/queryKeys'
import {
  commandErrorMessage,
  getSongVersions,
  lookupSinger,
  searchBilibiliSongs
} from '../../services/desktopApi'
import type {CatalogSong, SongGroup, SongPage, SongVersion, SongVersionKind} from '../../domain/bilibili'
import {formatDuration} from '../../shared/time'
import {getVideoParts} from '../../services/desktopApi'
import {chooseTrackPlaylist} from '../library/trackActionStore'
import type {Track} from '../../domain/track'
import {toTrack} from '../../services/collectionTrack'
import {labelTrackWithSong} from '../../services/trackIdentity'
import {pickVersionPart} from './versionPart'
import {readCachedSearch, writeCachedSearch} from '../../services/searchCache'
import {SongVersionList} from './SongVersionList'
import {buildSingerPlaylist, useSingerPlaylist} from './singerPlaylist'
import {isMobile} from '../../services/platform'
import {MobilePage} from '../../shared/MobilePage'
import {chooseDownload} from '../downloads/downloadRequest'
import {usePlayerStore} from '../player/playerStore'
import {accountEpoch} from '../../services/accountScope'
import './song-list.css'

type ResolvedSong = {song: CatalogSong; version: SongVersion; track: Track}

// Rows taken out of the search results. A catalogue entry is only search
// metadata here (not a download, like or playlist item), so the removal is a
// session-local view choice and can be undone from the results themselves.
const ignoredCatalogRows = new Set<string>()

/** Resolve each selected catalogue song to its best playable upload. */
async function resolveSongs(songs: CatalogSong[], current: () => boolean): Promise<{tracks: Track[]; failed: number}> {
  const tracks: Track[] = []
  let failed = 0
  for (const song of songs) {
    if (!current()) return {tracks, failed}
    try {
      const versions = await getSongVersions(song)
      const best = versions.group?.versions[versions.group.best]
      if (!best) {
        failed++
        continue
      }
      const detail = await getVideoParts(best.bvid)
      const part = pickVersionPart(detail, song)
      if (!part) {
        failed++
        continue
      }
      tracks.push(labelTrackWithSong(toTrack(detail, part), song))
    } catch {
      failed++
    }
  }
  return {tracks, failed}
}

export function SongList({
  query,
  singer,
  onPlayVersion,
  onAddToPlaylist,
  onDownload
}: {
  readonly query: string
  /** The singer the list is about, for the one-click playlist's name. */
  readonly singer?: string
  readonly onPlayVersion: (song: CatalogSong, version: SongVersion, siblings: CatalogSong[]) => void
  readonly onAddToPlaylist?: (song: CatalogSong, version: SongVersion) => void
  readonly onDownload?: (song: CatalogSong, version: SongVersion) => void
}) {
  const trimmed = query.trim()
  const [opened, setOpened] = useState<CatalogSong | null>(null)
  const close = () => {
    setOpened(null)
  }
  /*
    A singer filter, applied by re-running the search under the singer's name.

    The filter is a *flag*, not just a string: searching "杨千嬅" and filtering to
    the singer "杨千嬅" are the same characters but different questions, and keying
    them the same meant the filter changed state without changing the query — which
    is why the button appeared to do nothing.
  */
  const [singerOnly, setSingerOnly] = useState('')
  /*
    "搜索同名歌曲": keep only rows whose *title* is the query.

    Searching "杨千嬅" returns her catalogue, because that is what the name means to
    the catalogue. Someone looking for the song of that name needs the opposite
    filter — the rows titled "杨千嬅" by whoever recorded it — which is what this
    switches on. It is a local filter, so it is honest about the rows already
    loaded instead of silently running a different query.
  */
  const [songTitlesOnly, setSongTitlesOnly] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [busyAction, setBusyAction] = useState(false)
  const [selectionMessage, setSelectionMessage] = useState<{kind: 'error' | 'info'; text: string} | null>(null)
  const alive = useRef(true)
  const actionRef = useRef(0)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      actionRef.current++
    }
  }, [])
  useEffect(() => {
    setSelecting(false)
    setSelectedIds(new Set())
    setSelectionMessage(null)
    ignoredCatalogRows.clear()
  }, [trimmed])
  const queryScope = `text:${trimmed}`
  const client = useQueryClient()

  /*
    Warm the catalogue while the user is still typing.

    The catalogue takes 2–5 s to answer, and the time is all server-side: DNS,
    connection and transfer are milliseconds, the wait is the endpoint thinking
    (measured repeatedly; a smaller page size only moves it by ~0.5 s). That cannot
    be shortened from here.

    What can change is who waits. Typing "林俊杰" takes a second or two on its own,
    and that time was idle. A short debounce after the last keystroke starts the
    request, so by the time the query is submitted the answer is often already in
    the cache — the same request, made earlier rather than faster.

    400 ms is long enough that mid-word keystrokes do not each fire a request (which
    would be several per search and rude to a free endpoint), and short enough to
    finish inside normal typing pauses. A burst of eight different queries was
    answered without any sign of rate limiting, so a handful of these is safe.
  */
  useEffect(() => {
    if (!trimmed) return
    const timer = setTimeout(() => {
      const key = accountQueryKey('song-search', `text:${trimmed}`)
      // Already cached, already loading, or the list is on screen: nothing to do.
      if (client.getQueryData(key) || client.isFetching({queryKey: key})) return
      void client.prefetchInfiniteQuery({
        queryKey: key,
        queryFn: async () => {
          const cached = readCachedSearch<SongPage>(`text:${trimmed}:0`)
          if (cached) return cached
          const page = await searchBilibiliSongs(trimmed, 0)
          writeCachedSearch(`text:${trimmed}:0`, page)
          return page
        },
        initialPageParam: 0,
        // Warm one page only; further pages are fetched when the user scrolls.
        getNextPageParam: () => undefined,
        staleTime: 10 * 60_000
      })
    }, 400)
    return () => clearTimeout(timer)
  }, [trimmed, client])

  const songs = useInfiniteQuery({
    queryKey: accountQueryKey('song-search', queryScope),
    queryFn: async ({pageParam}) => {
      /*
        Read through the on-disk cache first.

        The catalogue answers this in three to five seconds when it answers at
        all, so a repeated query should not pay that again. The cache is keyed by
        query and page offset and bounded by the user's own size setting; see
        `searchCache` for the eviction policy.
      */
      const key = `${queryScope}:${pageParam}`
      const cached = readCachedSearch<SongPage>(key)
      if (cached) return cached
      const page = await searchBilibiliSongs(trimmed, pageParam)
      writeCachedSearch(key, page)
      return page
    },
    initialPageParam: 0,
    getNextPageParam: last => (last.hasMore ? last.nextOffset : undefined),
    enabled: Boolean(trimmed),
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    retry: false
  })

  if (!trimmed) return null

  if (opened) {
    // The list the user came from, so the queue is that list rather than one song.
    // It is read here because the version page renders before the list below has
    // computed its own copy.
    const fromList = songs.data?.pages.flatMap(page => page.songs) ?? []
    const page = (
      <SongVersionsPage
        song={opened}
        siblings={fromList}
        onBack={close}
        onPlayVersion={onPlayVersion}
        onAddToPlaylist={onAddToPlaylist}
        onDownload={onDownload}
      />
    )
    return isMobile ? <MobilePage title="歌曲版本" onBack={close} className="song-versions-page-mobile">{page}</MobilePage> : page
  }

  if (songs.isPending) {
    return (
      <p role="status" className="song-list-status">
        <LoaderCircle size={16} className="spin" />
        正在搜索曲库…
      </p>
    )
  }
  if (songs.isError) {
    // A failed search is not "no such song". Saying so, with a retry, is the
    // difference between "the catalogue is down" and "your song does not exist".
    return (
      <div className="song-list-status error">
        <CircleAlert size={16} />
        <span>搜索失败：{commandErrorMessage(songs.error)}</span>
        <button type="button" onClick={() => void songs.refetch()}>
          <RefreshCw size={14} />
          重试
        </button>
      </div>
    )
  }

  const items = songs.data.pages.flatMap(page => page.songs)
  /*
    A singer filter is a *filter*, not a second search.

    Searching a singer's name already returns their songs — that is what the
    catalogue does — so re-running the query under the same words changed nothing
    and the button looked dead. What the offer actually means is "drop the rows
    this person is not on": a duet partner, a cover credited to someone else, the
    same-named song. Filtering accomplishes that and needs no request at all.
  */
  const filtered = songTitlesOnly
    ? items.filter(song => {
        // Compare the song title, not the artist: this filter exists for the query
        // that names a song rather than a performer.
        const title = song.name.trim()
        const wanted = trimmed.trim()
        const withoutSuffix = title.indexOf('(') >= 0 ? title.slice(0, title.indexOf('(')).trimEnd() : title.indexOf('（') >= 0 ? title.slice(0, title.indexOf('（')).trimEnd() : title
        return title === wanted || withoutSuffix === wanted
      })
    : items
  const visible = filtered.filter(song => !ignoredCatalogRows.has(song.id))
  const hiddenCount = filtered.length - visible.length
  const hideSong = (song: CatalogSong) => {
    ignoredCatalogRows.add(song.id)
    setSelectedIds(existing => {
      const next = new Set(existing)
      next.delete(song.id)
      return next
    })
  }
  const unhideSongs = () => {
    ignoredCatalogRows.clear()
  }
  const selectedSongs = visible.filter(song => selectedIds.has(song.id))
  const selectedCount = selectedSongs.length
  const toggleSong = (id: string) =>
    setSelectedIds(existing => {
      const next = new Set(existing)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const exitSelection = () => {
    setSelecting(false)
    setSelectedIds(new Set())
    setSelectionMessage(null)
  }
  const runSelection = async (action: 'next' | 'playlist' | 'download') => {
    if (busyAction || !selectedSongs.length) return
    const request = ++actionRef.current
    const epoch = accountEpoch()
    const current = () => alive.current && request === actionRef.current && epoch === accountEpoch()
    setBusyAction(true)
    setSelectionMessage(null)
    try {
      const result = await resolveSongs(selectedSongs, current)
      if (!current()) return
      if (result.failed) {
        setSelectionMessage({kind: 'error', text: `${result.failed} 首未找到可播放的视频，已处理其余 ${result.tracks.length} 首。`})
      }
      if (!result.tracks.length) return
      if (action === 'playlist') chooseTrackPlaylist(result.tracks)
      else if (action === 'next') {
        usePlayerStore.getState().playNext(result.tracks)
        setSelectionMessage({kind: 'info', text: `已将 ${result.tracks.length} 首设为下一首播放`})
      } else {
        chooseDownload(result.tracks)
        if (!result.failed) setSelectionMessage({kind: 'info', text: `已准备下载 ${result.tracks.length} 首`})
      }
    } catch (cause) {
      if (current()) setSelectionMessage({kind: 'error', text: commandErrorMessage(cause)})
    } finally {
      if (current()) setBusyAction(false)
    }
  }
  // Every page reports the same total; the first one is the catalogue's count.
  const total = songs.data.pages[0]?.total ?? items.length
  if (!items.length) {
    return (
      <div className="song-list-empty">
        <p className="song-list-status">
          <SearchX size={16} />
          曲库里没有「{trimmed}」这首歌。
        </p>
        {/*
          An empty catalogue answer is not a dead end: Bilibili still has uploads.
          Pointing at the other tab is more useful than an apology.
        */}
        <p className="song-list-empty-hint">可以到「完整搜索」按 B 站视频找找看。</p>
        <SingerHint keyword={trimmed} onSearchSongs={() => setSongTitlesOnly(true)} />
      </div>
    )
  }


  return (
    <div className="song-list">
      <div className="song-list-sticky">
      <div className="song-list-bar">
        <span className="song-list-count">
          {songTitlesOnly ? '同名歌曲 · ' : ''}
          共 {total} 首{!songTitlesOnly && items.length < total && ` · 已加载 ${items.length} 首`}
        </span>
        {/* The way back out of the same-name filter, so it is not a one-way door. */}
        {songTitlesOnly && (
          <button type="button" className="song-list-clear-filter" onClick={() => setSongTitlesOnly(false)}>
            <X size={13} />
            显示全部结果
          </button>
        )}
        {/*
          One click turns the whole list into a playlist. Searching a singer and
          then opening every song to add it is the wrong shape for "I want to hear
          more of this person".
        */}
        <SingerPlaylistButton singer={singer} songs={visible} />
        <button
          type="button"
          className="song-list-select-toggle"
          aria-pressed={selecting}
          onClick={() => {
            if (selecting) exitSelection()
            else {
              setSelectionMessage(null)
              setSelecting(true)
            }
          }}
        >
          {selecting ? '完成' : '多选'}
        </button>
      </div>
      {selecting && (
        <div className="song-list-selection" role="toolbar" aria-label="已选歌曲操作">
          <button
            type="button"
            disabled={busyAction}
            onClick={() => setSelectedIds(selectedCount === visible.length ? new Set() : new Set(visible.map(song => song.id)))}
          >
            {selectedCount === visible.length && visible.length ? '取消全选' : '全选'}
          </button>
          <span role="status">已选 {selectedCount} 首</span>
          <button type="button" disabled={busyAction || !selectedCount} onClick={() => void runSelection('next')}>
            <ListPlus size={15} />
            下一首播放
          </button>
          <button type="button" disabled={busyAction || !selectedCount} onClick={() => void runSelection('playlist')}>
            <Plus size={15} />
            加入歌单
          </button>
          <button type="button" disabled={busyAction || !selectedCount} onClick={() => void runSelection('download')}>
            <Download size={15} />
            下载所选
          </button>
          <button type="button" disabled={busyAction} onClick={exitSelection}>
            <Check size={15} />
            完成
          </button>
          {selectionMessage && (
            <p className={selectionMessage.kind === 'error' ? 'song-selection-message error' : 'song-selection-message'} role={selectionMessage.kind === 'error' ? 'alert' : 'status'}>
              {selectionMessage.text}
            </p>
          )}
        </div>
      )}
      {selecting && <p className="batch-selection-hint song-selection-hint">点击歌曲即可选择，再点一次取消；选好后点「完成」退出多选。</p>}
      </div>
      {hiddenCount > 0 && (
        <p className="song-list-hidden-note" role="status">
          已从结果中移除 {hiddenCount} 首
          <button type="button" onClick={unhideSongs}>
            显示已移除的歌曲
          </button>
        </p>
      )}
      <div className="song-list-head" aria-hidden="true">
        <span>#</span>
        <span>歌名</span>
        <span>歌手</span>
        <span>专辑</span>
        <span>时长</span>
        <span />
      </div>
      {visible.map(song => (
        <SongRow
          key={song.id}
          song={song}
          index={items.indexOf(song)}
          siblings={visible}
          onOpen={() => {
            if (selecting) return
            setOpened(song)
          }}
          onPlayVersion={onPlayVersion}
          selecting={selecting}
          selected={selectedIds.has(song.id)}
          onToggle={() => toggleSong(song.id)}
          onRemove={() => hideSong(song)}
        />
      ))}
      {/*
        Manual paging, not scroll-triggered.
        Auto-loading fired as soon as the end came into view, so anything placed
        under the list — the singer hint, the count — was pushed away the moment
        it was reached. A button makes the list finite and keeps what is under it
        where the reader left it.
      */}
      {songs.hasNextPage && (
        <LoadMore
          busy={songs.isFetchingNextPage}
          onLoad={() => void songs.fetchNextPage()}
          label="加载更多歌曲"
          automatic={false}
          presentation="button"
        />
      )}
      {/*
        The same-named case: "杨千嬅" is a singer and also the title of songs by
        other people. Searching the name returns the singer's catalogue, so someone
        looking for the *song* has to be told the other reading exists.
      */}
      <SingerHint keyword={trimmed} onSearchSongs={() => setSongTitlesOnly(true)} />
    </div>
  )
}

/**
 * "同样名为「X」的歌曲" — offered under a list that is actually a singer's catalogue.
 *
 * The previous version offered "只看 TA 的歌", which changed nothing: searching a
 * singer's name already returns that singer's songs, so the button had no visible
 * effect and read as broken. The real ambiguity is the other direction — the words
 * also name songs by other artists — so that is what this offers.
 *
 * It stays a single quiet line under the list. The results are the answer to what
 * was typed; this is a footnote for the case where the question was the other one.
 */
function SingerHint({keyword, onSearchSongs}: {readonly keyword: string; readonly onSearchSongs: () => void}) {
  const singer = useQuery({
    queryKey: accountQueryKey('singer-lookup', keyword),
    queryFn: () => lookupSinger(keyword),
    staleTime: 60 * 60_000,
    gcTime: 60 * 60_000,
    retry: false
  })
  const match = singer.data
  if (!match) return null
  return (
    <p className="song-singer-hint">
      <UserRound size={13} />
      <span>
        「{match.name}」是一位歌手{match.songCount > 0 && `，唱过 ${match.songCount} 首`}。想找的是同名的歌？
      </span>
      <button type="button" onClick={onSearchSongs}>
        搜索同名歌曲
      </button>
    </p>
  )
}

function SongRow({
  song,
  index,
  siblings,
  onOpen,
  onPlayVersion,
  selecting,
  selected,
  onToggle,
  onRemove
}: {
  readonly song: CatalogSong
  readonly index: number
  /** The whole visible list, used to build a queue instead of a one-track play. */
  readonly siblings: CatalogSong[]
  readonly onOpen: () => void
  readonly onPlayVersion: (song: CatalogSong, version: SongVersion, siblings: CatalogSong[]) => void
  readonly selecting: boolean
  readonly selected: boolean
  readonly onToggle: () => void
  readonly onRemove: () => void
}) {
  // The row's play button needs the version list, which is one request away. It
  // stays a play-on-open rather than pre-fetching every row: pre-fetching is the
  // design that made a page cost twenty Bilibili searches.
  const [loading, setLoading] = useState(false)
  const [adding, setAdding] = useState(false)
  const [addError, setAddError] = useState('')
  const playBest = async () => {
    if (loading) return
    setLoading(true)
    try {
      const versions = await getSongVersions(song)
      const best = versions.group?.versions[versions.group.best]
      if (best) onPlayVersion(song, best, siblings)
    } catch {
      /* the player reports nothing because nothing started */
    } finally {
      setLoading(false)
    }
  }
  /*
    Right-click or the row's "more" button opens the same menu. It can play the
    song, keep it in a playlist, or take it out of these results.

    A catalogue entry is search metadata, not a saved song or a file: "remove
    from results" only hides this row for the current session. It does not
    delete downloads, likes, playlists or play history. Keeping a song still
    resolves its best upload only when that item is chosen.
  */
  const [menuAt, setMenuAt] = useState<{x: number; y: number} | null>(null)
  const addToPlaylist = async () => {
    setMenuAt(null)
    if (adding) return
    setAdding(true)
    setAddError('')
    try {
      const versions = await getSongVersions(song)
      const best = versions.group?.versions[versions.group.best]
      if (!best) {
        setAddError('B 站还没有这首歌的上传')
        return
      }
      const detail = await getVideoParts(best.bvid)
      const part = pickVersionPart(detail, song)
      if (!part) {
        setAddError('这个视频没有可播放的分段')
        return
      }
      chooseTrackPlaylist([labelTrackWithSong(toTrack(detail, part), song)])
    } catch (cause) {
      setAddError(commandErrorMessage(cause))
    } finally {
      setAdding(false)
    }
  }
  return (
    <div
      className={selecting ? `song-list-row selecting${selected ? ' selected' : ''}` : 'song-list-row'}
      data-selected={selecting && selected ? 'true' : undefined}
      onContextMenu={event => {
        if (selecting) return
        event.preventDefault()
        setMenuAt({x: event.clientX, y: event.clientY})
      }}
    >
      {menuAt && !selecting && (
        <SongRowMenu
          at={menuAt}
          song={song}
          busy={adding}
          error={addError}
          onClose={() => setMenuAt(null)}
          onRemove={() => {
            onRemove()
            setMenuAt(null)
          }}
          onPlay={() => {
            setMenuAt(null)
            void playBest()
          }}
          onAdd={() => void addToPlaylist()}
        />
      )}
      <button
        type="button"
        className="song-list-main"
        onClick={selecting ? onToggle : onOpen}
        aria-pressed={selecting ? selected : undefined}
        aria-label={selecting ? `${selected ? '取消选择' : '选择'} ${song.name}` : `打开 ${song.name} 的版本列表`}
      >
        {selecting && <span className="song-list-check">{selected ? <SquareCheck size={20} /> : <Square size={20} />}</span>}
        <span className="song-list-index">{index + 1}</span>
        <Artwork className="song-list-art" src={song.coverUrl || undefined} />
        <span className="song-list-title">
          <strong title={song.name}>{song.name}</strong>
        </span>
        <span className="song-list-artist" title={song.artist}>
          {song.artist || '—'}
        </span>
        <span className="song-list-album" title={song.album ?? undefined}>
          {song.album ?? '—'}
        </span>
        <span className="song-list-duration">{formatDuration(song.durationSeconds)}</span>
        <span className="song-list-go">
          <ChevronRight size={15} />
        </span>
      </button>
      {!selecting && (
        <button
          type="button"
          className="song-list-more"
          aria-label={`${song.name} 更多操作`}
          aria-haspopup="menu"
          title="更多操作"
          onClick={event => {
            const rect = event.currentTarget.getBoundingClientRect()
            setMenuAt({x: rect.right, y: rect.bottom + 6})
          }}
        >
          <MoreHorizontal size={17} />
        </button>
      )}
      {!selecting && (
        <button
          type="button"
          className="song-list-play"
          aria-label={`播放 ${song.name}`}
          title="播放最匹配的版本"
          disabled={loading}
          onClick={() => void playBest()}
        >
          {loading ? <LoaderCircle size={15} className="spin" /> : <Play size={15} fill="currentColor" />}
        </button>
      )}
    </div>
  )
}

/**
 * Turn the current list into a playlist.
 *
 * The run is long — one Bilibili call plus one library write per song — so the
 * button shows progress and can be stopped. What was already added stays: a
 * partial playlist named after the singer is still useful.
 */
/**
 * Turn the visible songs into a playlist.
 *
 * The label says how many, because "全部" is ambiguous once the list has hundreds
 * of rows: the button adds the rows on screen, capped, not the singer's whole
 * catalogue. Saying the number up front is cheaper than a surprise afterwards.
 */
function SingerPlaylistButton({singer, songs}: {readonly singer?: string; readonly songs: CatalogSong[]}) {
  const progress = useSingerPlaylist(state => state.progress)
  const cancel = useSingerPlaylist(state => state.cancel)
  const client = useQueryClient()
  const [done, setDone] = useState('')
  const count = Math.min(songs.length, 50)
  const started = progress && !progress.finished
  if (started) {
    return (
      <span className="singer-playlist-running" role="status">
        <LoaderCircle size={14} className="spin" />
        {progress.added}/{progress.total}
        <button type="button" onClick={cancel} disabled={progress.finished || !progress.running}>
          停止
        </button>
      </span>
    )
  }
  if (done) {
    return (
      <span className="singer-playlist-done" role="status">
        <Check size={14} />
        {done}
      </span>
    )
  }
  return (
    <button
      type="button"
      className="singer-playlist-button"
      disabled={!songs.length}
      title={`把当前加载的 ${count} 首做成一个歌单，每首取最匹配的版本`}
      onClick={() => {
        void buildSingerPlaylist(singer ?? '', songs, client).then(() => {
          const finished = useSingerPlaylist.getState().progress
          if (finished) setDone(`已建歌单「${finished.playlist}」· ${finished.added} 首`)
        })
      }}
    >
      <ListPlus size={15} />
      做成歌单（{count} 首）
    </button>
  )
}

/**
 * The version list with a kind filter above it.
 *
 * For a song with twenty uploads the useful question is usually "where is the
 * studio take" or "is there a live one", not "which has the highest score". The
 * filter answers that in one click; the list underneath stays score-ordered, so
 * the best upload is still the first thing in each kind.
 */
function VersionSection({
  song,
  group,
  siblings,
  onPlayVersion,
  onAddToPlaylist,
  onDownload
}: {
  readonly song: CatalogSong
  readonly group: SongGroup
  readonly siblings: CatalogSong[]
  readonly onPlayVersion: (song: CatalogSong, version: SongVersion, siblings: CatalogSong[]) => void
  readonly onAddToPlaylist?: (song: CatalogSong, version: SongVersion) => void
  readonly onDownload?: (song: CatalogSong, version: SongVersion) => void
}) {
  const [kind, setKind] = useState<SongVersionKind | 'all'>('all')
  // Counts come from the whole list, not the filtered one, or the numbers change
  // as soon as a filter is applied and stop being a way to choose.
  const counts = useMemo(() => {
    const tally: Partial<Record<SongVersionKind, number>> = {}
    for (const version of group.versions) tally[version.kind] = (tally[version.kind] ?? 0) + 1
    return tally
  }, [group.versions])
  const shown = kind === 'all' ? group.versions : group.versions.filter(version => version.kind === kind)
  // The best index is relative to the unfiltered list; recompute it for the view.
  const bestIndex = shown.findIndex(version => version.bvid === group.versions[group.best]?.bvid)

  const kinds: {id: SongVersionKind | 'all'; label: string; count: number}[] = [
    {id: 'all', label: '全部', count: group.versions.length},
    ...(Object.entries(counts) as [SongVersionKind, number][])
      .sort((a, b) => b[1] - a[1])
      .map(([id, count]) => ({id, label: versionKindLabel(id), count}))
  ]

  return (
    <>
      {kinds.length > 2 && (
        <div className="song-version-filter" role="tablist" aria-label="版本类型">
          {kinds.map(entry => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={kind === entry.id}
              className={kind === entry.id ? 'active' : undefined}
              onClick={() => setKind(entry.id)}
            >
              {entry.label}
              <span>{entry.count}</span>
            </button>
          ))}
        </div>
      )}
      <p className="song-versions-hint">
        {kind === 'all'
          ? `共 ${group.versions.length} 个版本，按与「${song.name}」的版本类型和时长匹配度排列，不是音质排行`
          : `共 ${shown.length} 个${versionKindLabel(kind as SongVersionKind)}版本`}
      </p>
      <SongVersionList
        versions={shown}
        best={bestIndex >= 0 ? bestIndex : 0}
        // Pass the song list, not a single-entry array.
        //
        // The previous version passed `[song]`, which made the queue exactly one
        // track long — so inside a song's page, next/previous restarted the same
        // song. The queue should be what the user was browsing: the songs in the
        // list they came from, with this song already in it.
        onPlay={version => onPlayVersion(song, version, siblings)}
        onAddToPlaylist={onAddToPlaylist ? version => onAddToPlaylist(song, version) : undefined}
        onDownload={onDownload ? version => onDownload(song, version) : undefined}
      />
    </>
  )
}

/** The Chinese name for a version kind, for the filter tabs. */
function versionKindLabel(kind: SongVersionKind): string {
  switch (kind) {
    case 'original':
      return '原唱'
    case 'live':
      return '现场'
    case 'cover':
      return '翻唱'
    case 'instrumental':
      return '伴奏/演奏'
    case 'karaoke':
      return '卡拉OK'
    case 'instructional':
      return '教学'
    default:
      return '其他'
  }
}
/** The versions of one song, and the place the user picks from. */
function SongVersionsPage({
  song,
  siblings,
  onBack,
  onPlayVersion,
  onAddToPlaylist,
  onDownload
}: {
  readonly song: CatalogSong
  /** The list this song was opened from; becomes the queue. */
  readonly siblings: CatalogSong[]
  readonly onBack: () => void
  readonly onPlayVersion: (song: CatalogSong, version: SongVersion, siblings: CatalogSong[]) => void
  readonly onAddToPlaylist?: (song: CatalogSong, version: SongVersion) => void
  readonly onDownload?: (song: CatalogSong, version: SongVersion) => void
}) {
  const versions = useQuery({
    queryKey: accountQueryKey('song-versions', song.id),
    queryFn: () => getSongVersions(song),
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    retry: false
  })
  const group: SongGroup | null | undefined = versions.data?.group
  const best = group?.versions[group.best]
  return (
    <div className="song-versions-page">
      <button type="button" className="song-versions-back" onClick={onBack}>
        <ArrowLeft size={15} />
        返回列表
      </button>
      <header className="song-versions-head">
        <Artwork className="song-versions-art" src={song.coverUrl || group?.coverUrl || undefined} />
        <div className="song-versions-copy">
          <h2>{song.name}</h2>
          <p>
            {song.artist || '未知歌手'}
            {song.album && ` · ${song.album}`}
            {song.durationSeconds > 0 && ` · ${formatDuration(song.durationSeconds)}`}
          </p>
        </div>
        <div className="song-versions-actions">
          <button type="button" disabled={!best} onClick={() => best && onDownload?.(song, best)}>
            <Download size={15} />
            下载
          </button>
          <button type="button" disabled={!best} onClick={() => best && onAddToPlaylist?.(song, best)}>
            <Plus size={15} />
            收藏
          </button>
        </div>
      </header>
      {versions.isPending ? (
        <p role="status" className="song-list-status">
          <LoaderCircle size={16} className="spin" />
          正在 B 站查找这首歌的上传…
        </p>
      ) : versions.isError ? (
        <div className="song-list-status error">
          <CircleAlert size={16} />
          <span>{commandErrorMessage(versions.error)}</span>
          <button type="button" onClick={() => void versions.refetch()}>
            <RefreshCw size={14} />
            重试
          </button>
        </div>
      ) : group && group.versions.length > 0 ? (
        <VersionSection song={song} group={group} siblings={siblings} onPlayVersion={onPlayVersion} onAddToPlaylist={onAddToPlaylist} onDownload={onDownload} />
      ) : (
        <p className="song-list-status">
          <SearchX size={16} />
          B 站还没有这首歌的上传。可以到「完整搜索」按视频找找看。
        </p>
      )}
    </div>
  )
}

/**
 * The context menu for one catalogue row.
 *
 * Positioned at the pointer and clamped to the window, so a right-click near the
 * bottom edge opens upwards instead of off-screen. Closes on Escape, on a click
 * elsewhere, and on scroll — a menu that stays put while the page moves under it
 * points at the wrong row.
 */
function SongRowMenu({
  at,
  song,
  busy,
  error,
  onClose,
  onRemove,
  onPlay,
  onAdd
}: {
  readonly at: {x: number; y: number}
  readonly song: CatalogSong
  readonly busy: boolean
  /** The last failure, shown in place so a rejected command is not silent. */
  readonly error: string
  readonly onClose: () => void
  readonly onRemove: () => void
  readonly onPlay: () => void
  readonly onAdd: () => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const place = () => {
      const element = panel.current
      if (!element) return
      const width = window.innerWidth
      const height = window.innerHeight
      element.style.left = `${Math.max(8, Math.min(at.x, width - element.offsetWidth - 8))}px`
      element.style.top = `${Math.max(8, Math.min(at.y, height - element.offsetHeight - 8))}px`
    }
    place()
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    const away = (event: MouseEvent) => {
      if (panel.current && !panel.current.contains(event.target as Node)) onClose()
    }
    window.addEventListener('keydown', dismiss)
    window.addEventListener('mousedown', away)
    window.addEventListener('resize', onClose)
    window.addEventListener('scroll', onClose, true)
    return () => {
      window.removeEventListener('keydown', dismiss)
      window.removeEventListener('mousedown', away)
      window.removeEventListener('resize', onClose)
      window.removeEventListener('scroll', onClose, true)
    }
  }, [at.x, at.y, onClose])
  return (
    <div ref={panel} className="song-row-menu" role="menu" style={{left: at.x, top: at.y}}>
      <p className="song-row-menu-title" title={song.name}>
        {song.name}
      </p>
      <button type="button" role="menuitem" onClick={onPlay}>
        <Play size={15} />
        播放
      </button>
      <button type="button" role="menuitem" disabled={busy} onClick={onAdd}>
        <ListPlus size={15} />
        {busy ? '正在解析…' : '加入歌单…'}
      </button>
      <button type="button" role="menuitem" className="song-row-menu-danger" onClick={onRemove}>
        <X size={15} />
        从搜索结果移除
      </button>
    </div>
  )
}
