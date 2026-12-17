import {useListRows} from '../../shared/useListRows'
import {useListDataDuringNavigation, useListReveal} from '../../shared/useListMotion'
import {ListSkeleton} from '../../shared/ListSkeleton'
import {accountQueryKey} from '../../services/queryKeys'
import {canManageVisibility, videoScope} from '../../domain/contentVisibility'
import {chooseDownload} from '../downloads/downloadRequest'
import {CollectionDialog} from '../../shared/CollectionDialog'
import {VideoResultRow} from '../../shared/VideoResultRow'
import {CreatorsView} from '../collections/CreatorsView'
import {SwipeTabPages} from '../../shared/SwipeTabPages'
import {isMobile} from '../../services/platform'
import {MobilePartsPage} from '../library/MobilePartsPage'
import {toTrack} from '../../services/collectionTrack'
import {listCollections, type Collection, type Collections} from '../../services/collections'
import {CollectionBookmark, CollectionMenu} from '../collections/CollectionsView'
import {useInfiniteQuery, useQuery, useQueryClient} from '@tanstack/react-query'
import {ChevronDown, CircleAlert, Columns2, Download, Heart, ListChecks, ListPlus, ListVideo, LoaderCircle, Play, RefreshCw, SearchX, Square, SquareCheck, Waves} from '../../shared/icons'
import {useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode} from 'react'
import type {Track} from '../../domain/track'
import {accountEpoch} from '../../services/accountScope'
import {labelTrackWithSong} from '../../services/trackIdentity'
import {getSeason, seasonTracks} from '../../services/mediaSources'
import {adoptSeasonQueue, playbackIntent, seasonPlaybackQueue, usePlayerStore} from '../player/playerStore'
import {commandErrorMessage, getSongVersions, getVideoParts, inDesktopShell, saveLibraryTrack, searchBilibili, toggleStoredFavorite} from '../../services/desktopApi'
import type {BiliSearchItem, BiliVideoAccess, BiliVideoParts} from '../../domain/bilibili'
import {retryOnceUnlessBiliPaused} from '../../services/biliRequestStatus'
import {useVisibleVideoPages} from '../../shared/useVisibleVideoPages'
import {LoadMore} from '../../shared/LoadMore'
import {Artwork} from '../../shared/Artwork'
import {VideoPartsList} from '../library/VideoPartsList'
import {chooseTrackPlaylist, chooseVideoPlaylist} from '../library/trackActionStore'
import {beginFavorite, confirmLiked, useFavoriteIntent} from '../library/favoriteIntent'
import {SongList} from './SongList'
import {pickVersionPart} from './versionPart'
import type {CatalogSong, SongVersion} from '../../domain/bilibili'
import {downloadSelectionMessage, prepareDownloadSelection} from '../downloads/downloadSelection'
import './search-results.css'

type ExpandedState = {open?: boolean; loading?: boolean; detail?: BiliVideoParts; error?: string; request?: number}
const layoutPreferenceKey = 'bilibili-search-results-layout'
const minimumTwoColumnWidth = isMobile ? 620 : 720

function readColumnPreference() {
  try {
    return localStorage.getItem(layoutPreferenceKey) === 'columns'
  } catch {
    return false
  }
}

type VideoResultsProps = {
  readonly query: string
  readonly active?: boolean
  readonly onCollectionOpen?: (item: Collection) => void
}

function VideoResultsView({query, active = true, onCollectionOpen}: VideoResultsProps) {
  const listKey = query
  const [columns, setColumns] = useState(readColumnPreference)
  const [roomForColumns, setRoomForColumns] = useState(false)
  const twoColumns = columns && roomForColumns
  const [partsPage, setPartsPage] = useState<BiliVideoParts | null>(null)
  const [partsDialog, setPartsDialog] = useState<BiliSearchItem | null>(null)
  const partsTrigger = useRef<HTMLButtonElement>(null)
  const [context, setContext] = useState<{bvid: string; left: number; top: number; nonce: number}>()
  const [expanded, setExpanded] = useState<Record<string, ExpandedState>>({})
  // Filled by this list after a confirmed un-like; likes land in the shared
  // favorite session so every heart agrees after the destination dialog closes.
  const [unlikedHere, setUnlikedHere] = useState<Record<string, boolean>>({})
  const favoriteSession = useFavoriteIntent(state => state.liked)
  const favoritePending = useFavoriteIntent(state => state.pendingKeys)
  const [actionNotice, setActionNotice] = useState<{kind: 'info' | 'error'; text: string} | null>(null)
  useEffect(() => {
    if (actionNotice?.kind !== 'info') return
    const timer = window.setTimeout(() => setActionNotice(current => (current === actionNotice ? null : current)), 2400)
    return () => window.clearTimeout(timer)
  }, [actionNotice])
  const [downloadResolving, setDownloadResolving] = useState<string>()
  const downloadIntent = useRef(0)
  const [selecting, setSelecting] = useState(false)
  const [selectedBvids, setSelectedBvids] = useState<Set<string>>(() => new Set())
  const [batchBusy, setBatchBusy] = useState(false)
  const [batchMessage, setBatchMessage] = useState<{kind: 'error' | 'info'; text: string} | null>(null)
  const batchRequest = useRef(0)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      batchRequest.current++
    }
  }, [])
  useEffect(() => {
    setSelecting(false)
    setSelectedBvids(new Set())
    setBatchMessage(null)
  }, [listKey])
  const client = useQueryClient()
  useQuery({queryKey: accountQueryKey('collections'), queryFn: listCollections, enabled: active})
  const resultsSection = useRef<HTMLElement>(null)
  const resultList = useRef<HTMLDivElement>(null)
  const play = usePlayerStore(state => state.playFromList)
  const playNext = usePlayerStore(state => state.playNext)
  const selection = useRef(0)
  const browsing = useRef(0)
  const activeRef = useRef(active)
  activeRef.current = active
  useEffect(
    () => () => {
      selection.current++
      browsing.current++
      downloadIntent.current++
    },
    []
  )
  const result = useInfiniteQuery({
    queryKey: accountQueryKey('bilibili-search', query),
    initialPageParam: 1,
    queryFn: async ({pageParam}): Promise<{items: BiliSearchItem[]; total?: number; nextPage?: number}> => {
      // A search the user typed and submitted: worth remembering.
      const page = await searchBilibili(query, pageParam, pageParam === 1)
      const more = page.items.length && page.page * page.pageSize < page.total
      return {items: page.items, total: page.total, nextPage: more ? page.page + 1 : undefined}
    },
    getNextPageParam: last => last.nextPage,
    enabled: active && inDesktopShell && Boolean(query),
    staleTime: Infinity,
    refetchOnMount: false,
    retry: retryOnceUnlessBiliPaused
  })
  const searchData = useListDataDuringNavigation(result.data, listKey)
  const loadingResults = result.isLoading || Boolean(result.data && !searchData)
  const items = [...new Map(searchData?.pages.flatMap(page => page.items).map(item => [item.bvid, item]) || []).values()]
  const showingResults = loadingResults || items.length > 0
  const rendered = useListRows(items, `video-results:${listKey}`, {active})
  useListReveal(resultList, loadingResults, items.length > 0, active)
  useLayoutEffect(() => {
    const section = resultsSection.current
    if (!active || !showingResults || !section) return
    const measure = () => setRoomForColumns(section.clientWidth >= minimumTwoColumnWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(section)
    return () => observer.disconnect()
  }, [active, showingResults])
  useEffect(() => {
    if (!active) {
      partsTrigger.current = null
      setPartsDialog(null)
    } else if (!partsDialog) {
      const trigger = partsTrigger.current
      partsTrigger.current = null
      if (trigger?.isConnected && !trigger.closest('[hidden],[inert]')) trigger.focus({preventScroll: true})
    }
  }, [active, partsDialog])
  const toggleLayout = () => {
    const next = !columns
    setColumns(next)
    try {
      localStorage.setItem(layoutPreferenceKey, next ? 'columns' : 'list')
    } catch {
      /* Layout switching also works without persistent storage. */
    }
  }
  const add = async (track: Track) => {
    try {
      const stored = await saveLibraryTrack(track)
      playNext([stored])
      await client.invalidateQueries({queryKey: accountQueryKey('library')})
      setActionNotice({kind: 'info', text: '已设为下一首播放'})
    } catch (error) {
      setActionNotice({kind: 'error', text: commandErrorMessage(error)})
    }
  }
  /**
   * Heart on a search/video part. Unliked rows open the shared destination
   * dialog; a lit heart un-likes directly through the same account-scoped API
   * as before. Nothing is written until the person confirms in the dialog.
   */
  const togglePartFavorite = async (track: Track) => {
    const likedNow = favoriteSession[track.id] ?? (unlikedHere[track.id] ? false : track.liked)
    const key = `search-part:${track.id}`
    if (favoritePending[key]) return
    if (!likedNow) {
      beginFavorite({...track, liked: false}, key)
      return
    }
    setUnlikedHere(value => ({...value, [track.id]: true}))
    try {
      const stored = await saveLibraryTrack(track)
      const liked = await toggleStoredFavorite(stored.id)
      if (liked) {
        setUnlikedHere(value => {
          const copy = {...value}
          delete copy[track.id]
          return copy
        })
      }
      confirmLiked(stored.id, liked)
      usePlayerStore.getState().updateTrack({...stored, liked})
      await Promise.all(['library', 'playlists', 'home-recent'].map(key => client.invalidateQueries({queryKey: accountQueryKey(key)})))
    } catch (error) {
      setUnlikedHere(value => {
        const copy = {...value}
        delete copy[track.id]
        return copy
      })
      setActionNotice({kind: 'error', text: `取消喜欢失败，已恢复原状态：${commandErrorMessage(error)}`})
    }
  }

  const selectResult = async (item: BiliSearchItem, partCount?: number) => {
    if (partCount === 1) return
    const request = ++browsing.current
    const epoch = accountEpoch()
    const inline = !isMobile && !twoColumns
    const existing = expanded[item.bvid]
    if (twoColumns) setPartsDialog(item)
    if (existing?.detail && (!isMobile || twoColumns)) {
      if (inline || existing.error) {
        setExpanded(state => ({...state, [item.bvid]: {detail: existing.detail, open: inline ? !existing.open : existing.open}}))
      }
      return
    }
    setExpanded(state => ({...state, [item.bvid]: {...state[item.bvid], request, loading: true, error: undefined}}))
    try {
      const detail = existing?.detail || (await getVideoParts(item.bvid))
      if (epoch !== accountEpoch()) return
      const current = request === browsing.current && activeRef.current
      setExpanded(state => {
        const row = state[item.bvid]
        if (row?.request !== request) return state
        return {...state, [item.bvid]: {detail, open: current && inline ? detail.parts.length > 1 : row.open}}
      })
      if (current && isMobile && !twoColumns && detail.parts.length > 1) setPartsPage(detail)
    } catch (cause) {
      if (epoch !== accountEpoch()) return
      setExpanded(state => {
        const row = state[item.bvid]
        if (row?.request !== request) return state
        return {...state, [item.bvid]: {...row, request: undefined, loading: false, error: commandErrorMessage(cause)}}
      })
    }
  }
  const toggleResult = (bvid: string) =>
    setSelectedBvids(existing => {
      const next = new Set(existing)
      if (next.has(bvid)) next.delete(bvid)
      else next.add(bvid)
      return next
    })
  const exitBatch = () => {
    setSelecting(false)
    setSelectedBvids(new Set())
    setBatchMessage(null)
  }
  const batchItems = items.filter(item => selectedBvids.has(item.bvid))
  const expandBatch = async (chosen: BiliSearchItem[]) => {
    const tracks: Track[] = []
    let failed = 0
    for (const item of chosen) {
      if (batchRequest.current === 0) break
      try {
        const detail = await getVideoParts(item.bvid)
        const parts = detail.parts.map(part => toTrack(detail, part))
        if (parts.length) tracks.push(...parts)
        else failed++
      } catch {
        failed++
      }
    }
    return {tracks, failed}
  }
  const runVideoBatch = async (action: 'next' | 'playlist' | 'download') => {
    if (batchBusy || !batchItems.length) return
    const request = ++batchRequest.current
    const epoch = accountEpoch()
    const current = () => alive.current && batchRequest.current === request && epoch === accountEpoch()
    setBatchBusy(true)
    setActionNotice(null)
    setBatchMessage(null)
    try {
      const {tracks, failed} = await expandBatch(batchItems)
      if (!current()) return
      if (action === 'playlist') {
        if (tracks.length) chooseTrackPlaylist(tracks)
        if (failed) setBatchMessage({kind: 'error', text: `${failed} 个视频未读取到分 P`})
        return
      }
      if (!tracks.length) {
        setBatchMessage({kind: 'error', text: '所选视频没有可播放的分 P'})
        return
      }
      if (action === 'next') {
        playNext(tracks)
        setBatchMessage({kind: failed ? 'error' : 'info', text: failed ? `已将 ${tracks.length} 首设为下一首播放，${failed} 个视频未读取到分 P` : `已将 ${tracks.length} 首设为下一首播放`})
      } else {
        const result = await prepareDownloadSelection(tracks, undefined, current)
        if (!result || !current()) return
        if (result.tracks.length) chooseDownload(result.tracks)
        const message = downloadSelectionMessage(result.failed + failed, result.tracks.length)
        if (message) setBatchMessage({kind: result.tracks.length ? 'info' : 'error', text: message})
      }
    } catch (cause) {
      if (current()) setBatchMessage({kind: 'error', text: commandErrorMessage(cause)})
    } finally {
      if (alive.current && epoch === accountEpoch()) setBatchBusy(false)
    }
  }
  const resultAction = async (item: BiliSearchItem, action: 'playlist' | 'queue' | 'play' | 'download', useSeason = true) => {
    const request = action === 'play' ? ++selection.current : selection.current
    const downloadRequest = action === 'download' ? ++downloadIntent.current : 0
    if (action === 'download') setDownloadResolving(item.bvid)
    const epoch = accountEpoch()
    const before = playbackIntent()
    try {
      const detail = expanded[item.bvid]?.detail || (await getVideoParts(item.bvid))
      if (epoch !== accountEpoch()) return
      setExpanded(state => ({...state, [item.bvid]: {...state[item.bvid], detail}}))
      const tracks = detail.parts.map(part => toTrack(detail, part))
      if (action === 'download') {
        const current = () => epoch === accountEpoch() && downloadRequest === downloadIntent.current
        const result = await prepareDownloadSelection(tracks, undefined, current)
        if (!result || !current()) return
        if (!result.tracks.length) setActionNotice({kind: 'error', text: downloadSelectionMessage(result.failed, 0)})
        else chooseDownload(result.tracks)
      } else if (action === 'playlist') chooseVideoPlaylist(detail)
      else if (action === 'queue') {
        playNext(tracks)
        setActionNotice({kind: 'info', text: '已设为下一首播放'})
      } else {
        if (request !== selection.current || before !== playbackIntent()) return
        const selected = tracks[0]
        if (!selected) {
          setActionNotice({kind: 'error', text: '暂无可播放内容'})
          return
        }
        const saved = () => client.getQueryData<Collections>(accountQueryKey('collections'))?.items ?? []
        void play(tracks, selected.id, {kind: 'video', title: detail.title, collectionRef: detail.bvid, visibilityManaged: canManageVisibility(videoScope(detail.bvid), saved(), tracks)})
        const intent = playbackIntent()
        if (useSeason && detail.season) {
          const {uploaderId, id} = detail.season
          void getSeason(uploaderId, id)
            .then(season => {
              if (epoch !== accountEpoch() || request !== selection.current) return
              const reference = `season:${uploaderId}:${id}`
              adoptSeasonQueue(intent, selected.id, seasonPlaybackQueue(seasonTracks(season), selected, tracks), season.summary.title, reference, canManageVisibility(reference, saved()))
            })
            .catch(() => undefined)
        }
      }
    } catch (cause) {
      if (epoch === accountEpoch() && (action !== 'download' || downloadRequest === downloadIntent.current)) setActionNotice({kind: 'error', text: commandErrorMessage(cause)})
    } finally {
      if (epoch === accountEpoch() && action === 'download' && downloadRequest === downloadIntent.current) setDownloadResolving(undefined)
    }
  }

  if (!inDesktopShell) return <EmptyState icon={Waves} title="桌面搜索已准备好" detail="请使用 npm run tauri dev 启动原生窗口，浏览器预览不会直接访问平台接口。" />
  if (loadingResults)
    return (
      <section ref={resultsSection} className="search-results video-result-layout" data-columns={twoColumns || undefined}>
        <ListSkeleton wide label="正在搜索视频" />
      </section>
    )
  const errorMessage = commandErrorMessage(result.error)
  const retryResults = () => void (result.isFetchNextPageError ? result.fetchNextPage() : result.refetch())
  const loadMore = result.hasNextPage && !rendered.more && <LoadMore busy={result.isFetchingNextPage} automatic={active && searchData === result.data && !result.isFetchNextPageError} onLoad={() => void result.fetchNextPage({cancelRefetch: false})} label={result.isFetchNextPageError ? '重试加载' : '加载更多结果'} />
  if (result.isError && !items.length)
    return (
      <EmptyState
        icon={CircleAlert}
        title="搜索暂时不可用"
        detail={errorMessage}
        action={
          <button onClick={retryResults}>
            <RefreshCw size={15} />
            重新尝试
          </button>
        }
      />
    )
  if (!items.length) return <EmptyState icon={SearchX} title="没有找到结果" detail="可以尝试歌曲名、歌手名或 BV 号" />

  const renderParts = (detail: BiliVideoParts) =>
    detail.parts.length ? (
      <VideoPartsList
        queueSource={{kind: 'video', title: detail.title}}
        tracks={detail.parts.map(part => toTrack(detail, part))}
        renderActions={track => {
          const liked = favoriteSession[track.id] ?? (unlikedHere[track.id] ? false : track.liked)
          return (
            <>
              <button className="icon-action" aria-label="下一首播放" title="下一首播放" onClick={() => void add(track)}>
                <ListPlus size={16} />
              </button>
              <button className={`icon-action${liked ? ' liked' : ''}`} aria-label={liked ? '取消喜欢' : '喜欢'} title={liked ? '取消喜欢' : '喜欢'} aria-busy={Boolean(favoritePending[`search-part:${track.id}`])} aria-pressed={Boolean(liked)} onClick={() => void togglePartFavorite(track)}>
                <Heart size={16} fill={liked ? 'currentColor' : 'none'} />
              </button>
            </>
          )
        }}
      />
    ) : (
      <p className="batch-message">暂无可播放的分 P</p>
    )
  const dialogState = partsDialog ? expanded[partsDialog.bvid] : undefined
  const notice = actionNotice && (
    <button className="library-toast" data-tone={actionNotice.kind} role={actionNotice.kind === 'error' ? 'alert' : 'status'} onClick={() => setActionNotice(null)}>
      {actionNotice.text}
    </button>
  )

  const showLayout = roomForColumns || !isMobile
  return (
    <section ref={resultsSection} className="search-results video-result-layout" aria-label="视频搜索结果" data-columns={twoColumns || undefined}>
      <header className="search-results-toolbar">
        <span>约 {searchData?.pages[0]?.total?.toLocaleString()} 个视频</span>
        <button type="button" className="search-layout-button" aria-pressed={selecting} disabled={!items.length} onClick={() => (selecting ? exitBatch() : setSelecting(true))}>
          <ListChecks size={16} aria-hidden="true" />
          {selecting ? '完成' : '多选'}
        </button>
        {showLayout && (
          <button type="button" className="search-layout-button" disabled={!roomForColumns} aria-pressed={twoColumns} onClick={toggleLayout} title={columns ? '切换为单列列表' : '切换为双列列表'}>
            <Columns2 size={16} aria-hidden="true" />
            双列
          </button>
        )}
      </header>
      {selecting && (
        <div className="search-batch" role="toolbar" aria-label="已选视频操作">
          <button type="button" disabled={batchBusy} onClick={() => setSelectedBvids(selectedBvids.size === items.length ? new Set() : new Set(items.map(item => item.bvid)))}>
            {selectedBvids.size === items.length && items.length ? '取消全选' : '全选'}
          </button>
          <span role="status">已选 {selectedBvids.size} 个视频</span>
          <button type="button" disabled={batchBusy || !batchItems.length} onClick={() => void runVideoBatch('next')}>
            <ListPlus size={15} />
            下一首播放
          </button>
          <button type="button" disabled={batchBusy || !batchItems.length} onClick={() => void runVideoBatch('playlist')}>
            <ListPlus size={15} />
            加入歌单
          </button>
          <button type="button" disabled={batchBusy || !batchItems.length} onClick={() => void runVideoBatch('download')}>
            <Download size={15} />
            下载所选
          </button>
          <button type="button" disabled={batchBusy} onClick={exitBatch}>
            完成
          </button>
          {batchMessage && (
            <p className={batchMessage.kind === 'error' ? 'search-batch-message error' : 'search-batch-message'} role={batchMessage.kind === 'error' ? 'alert' : 'status'}>
              {batchMessage.text}
            </p>
          )}
        </div>
      )}
      {selecting && <p className="batch-selection-hint">点击视频行选择，再点一次取消；选好后点「完成」退出多选。</p>}
      {!partsDialog && notice}
      <div className="video-result-list" ref={resultList}>
        {rendered.rows.map(item => {
          const state = expanded[item.bvid]
          const open = !twoColumns && Boolean(state?.open)
          return (
            <SearchResultCard
              key={item.bvid}
              bvid={item.bvid}
              active={active}
              detail={state?.detail}
              open={open}
              onContextMenu={e => {
                e.preventDefault()
                if (!isMobile) setContext({bvid: item.bvid, left: e.clientX, top: e.clientY, nonce: Date.now()})
              }}
            >
              {(partCount, current, access) => (
                <>
                  <VideoResultRow
                    title={item.title || item.bvid}
                    coverUrl={item.coverUrl}
                    durationSeconds={item.durationSeconds}
                    count={partCount}
                    uploaderName={item.uploaderName}
                    playCount={item.playCount}
                    publishedAt={item.publishedAt}
                    access={access}
                    currentId={current ? item.bvid : undefined}
                    onContextMenu={event => {
                      if (isMobile && !selecting) {
                        event.preventDefault()
                        void selectResult(item, partCount)
                      }
                    }}
                    onClick={() => (selecting ? toggleResult(item.bvid) : void resultAction(item, 'play'))}
                    selected={selecting ? selectedBvids.has(item.bvid) : undefined}
                    actions={
                      selecting ? (
                        <span className="search-batch-check" aria-hidden="true">
                          {selectedBvids.has(item.bvid) ? <SquareCheck size={20} /> : <Square size={20} />}
                        </span>
                      ) : (
                      <>
                        {!isMobile && (partCount ?? 0) > 1 && (
                          /*
                            Labelled, not just an arrow. A bare chevron in a row of
                            icons says nothing about what it opens — there is no
                            reason to guess that it means "this video has parts".
                            The count is included because it is the reason to
                            click at all.
                          */
                          <button
                            type="button"
                            className="icon-action parts-action"
                            aria-label={open ? `收起分P` : `查看分P（共 ${partCount} 个）`}
                            title={open ? '收起分P' : `查看分P（共 ${partCount} 个）`}
                            aria-haspopup={twoColumns ? 'dialog' : undefined}
                            aria-expanded={twoColumns ? undefined : open}
                            aria-controls={open ? `search-parts-${item.bvid}` : undefined}
                            disabled={!twoColumns && state?.loading}
                            onClick={event => {
                              if (twoColumns) partsTrigger.current = event.currentTarget
                              void selectResult(item, partCount)
                            }}
                          >
                            {state?.loading ? <LoaderCircle className="spin" size={15} /> : <ListVideo size={15} />}
                            {/*
                              Two characters, like the 收藏 button beside it. The
                              count is in the tooltip: inside a 32px action column
                              "100 个分P" wrapped to one character per line and
                              pushed the neighbouring buttons out of the row.
                            */}
                            <span>分P</span>
                          </button>
                        )}
                        <CollectionBookmark item={item} />
                        <CollectionMenu
                          item={item}
                          onOpen={onCollectionOpen ? () => onCollectionOpen({...item, folderId: ''}) : undefined}
                          contextPosition={context?.bvid === item.bvid ? context : undefined}
                          additionalActions={close => (
                            <>
                              {isMobile && (partCount ?? 0) > 1 && (
                                <button
                                  role="menuitem"
                                  onClick={() => {
                                    close()
                                    void selectResult(item, partCount)
                                  }}
                                >
                                  <ChevronDown size={16} />
                                  查看分 P
                                </button>
                              )}
                              <button
                                role="menuitem"
                                disabled={downloadResolving === item.bvid}
                                onClick={() => {
                                  close()
                                  void resultAction(item, 'download')
                                }}
                              >
                                {downloadResolving === item.bvid ? <LoaderCircle size={16} className="spin" /> : <Download size={16} />}
                                {(partCount ?? 0) > 1 ? '下载全部分 P…' : '下载音频…'}
                              </button>
                              <button
                                role="menuitem"
                                onClick={() => {
                                  close()
                                  void resultAction(item, 'playlist')
                                }}
                              >
                                <ListPlus size={16} />
                                收藏到歌单…
                              </button>
                              <button
                                role="menuitem"
                                onClick={() => {
                                  close()
                                  void resultAction(item, 'queue')
                                }}
                              >
                                <ListPlus size={16} />
                                下一首播放
                              </button>
                              <button
                                role="menuitem"
                                onClick={() => {
                                  close()
                                  void resultAction(item, 'play')
                                }}
                              >
                                <Play size={16} />
                                {open ? '播放全部分 P' : '播放'}
                              </button>
                            </>
                          )}
                        />
                      </>
                      )
                    }
                  />
                  {!twoColumns && state?.error && (
                    <div className="inline-error">
                      <CircleAlert size={14} />
                      {state.error}
                    </div>
                  )}
                  {open && state?.detail && <div id={`search-parts-${item.bvid}`}>{renderParts(state.detail)}</div>}
                </>
              )}
            </SearchResultCard>
          )
        })}
        {rendered.more && <div ref={rendered.tail} className="list-render-tail" aria-hidden="true" />}
      </div>
      {active && partsPage && <MobilePartsPage key={partsPage.bvid} detail={partsPage} onBack={() => setPartsPage(null)} />}
      {active && partsDialog && (
        <CollectionDialog title="选集" className="search-parts-dialog" onClose={() => setPartsDialog(null)}>
          <div className="search-parts-summary">
            <Artwork src={partsDialog.coverUrl} />
            <strong>{partsDialog.title || partsDialog.bvid}</strong>
          </div>
          {dialogState?.error ? (
            <div className="search-parts-message" role="alert">
              <span>{dialogState.error}</span>
              <button className="collection-flat-button" onClick={() => void selectResult(partsDialog)}>
                <RefreshCw size={15} />
                重试
              </button>
            </div>
          ) : dialogState?.detail ? (
            renderParts(dialogState.detail)
          ) : (
            <p className="search-parts-message" role="status">
              <LoaderCircle size={16} className="spin" />
              正在加载分 P
            </p>
          )}
          {notice}
        </CollectionDialog>
      )}
      {loadMore}
      {result.isFetchNextPageError && <p className="inline-error">{errorMessage}</p>}
    </section>
  )
}

function SearchResultCard({
  bvid,
  active,
  detail,
  open,
  onContextMenu,
  children
}: {
  readonly bvid: string
  readonly active: boolean
  readonly detail?: BiliVideoParts
  readonly open: boolean
  readonly onContextMenu: (event: MouseEvent) => void
  readonly children: (partCount: number | undefined, current: boolean, access?: BiliVideoAccess) => ReactNode
}) {
  const current = usePlayerStore(state => !open && state.current?.source.bvid === bvid)
  const {ref, pages, access} = useVisibleVideoPages<HTMLElement>(bvid, active && !detail, true)
  return (
    <article ref={ref} className="video-result-card" data-expanded={open || undefined} onContextMenu={onContextMenu}>
      {children(detail?.parts.length ?? pages?.length, current, detail ? detail.access : access)}
    </article>
  )
}

function EmptyState({icon: Icon, title, detail, spinning, action}: {readonly icon: typeof Waves; readonly title: string; readonly detail?: string; readonly spinning?: boolean; readonly action?: ReactNode}) {
  return (
    <div className="search-empty">
      <span>
        <Icon className={spinning ? 'spin' : ''} />
      </span>
      <h2>{title}</h2>
      {detail && <p>{detail}</p>}
      {action}
    </div>
  )
}


const searchTabs = [
  {id: 'song', label: '歌曲'},
  // Named "完整搜索" rather than "视频": what it offers is the unfiltered set of
  // uploads — covers, live takes, compilations, lessons — which is exactly what a
  // song search cannot show. Calling it 视频 made it read like a video tab, which
  // is not what it is for.
  {id: 'video', label: '完整搜索'},
  {id: 'creator', label: 'UP 主'}
] as const

export function SearchView(props: {readonly query: string; readonly active?: boolean; readonly onCollectionOpen?: (item: Collection) => void}) {
  // Songs first: this is a music player, and "find me this song" is the common
  // case. The complete list stays one tap away for everything the song view
  // deliberately leaves out.
  const [tab, setTab] = useState<'song' | 'video' | 'creator'>('song')
  return (
    <div className="search-view-tabs">
      <SwipeTabPages
        className="listening-tabs"
        tabs={searchTabs}
        value={tab}
        onChange={setTab}
        idPrefix="search-kind"
        panelId="search-kind-panel"
        label="搜索类型"
        renderPanel={(kind, paneActive) =>
          kind === 'song' ? (
            <SongResultsView {...props} active={Boolean(props.active) && paneActive} />
          ) : kind === 'video' ? (
            <VideoResultsView {...props} active={Boolean(props.active) && paneActive} />
          ) : (
            <CreatorsView query={props.query} onOpen={item => props.onCollectionOpen?.(item)} />
          )
        }
      />
    </div>
  )
}

/**
 * Song-level results, wired to playback.
 *
 * Playing a version goes through the same path as a video row: resolve the parts,
 * build a track, and hand it to the player. Keeping one path means the song view
 * inherits the queue behaviour, resume handling and error reporting the video
 * view already has.
 *
 * There is no mode switch here any more. A song search is the catalogue search;
 * everything the catalogue cannot answer is what the 完整搜索 tab is for. Offering
 * both in one tab made the two indistinguishable.
 */
function SongResultsView({query, active}: {readonly query: string; readonly active?: boolean}) {
  const playFromList = usePlayerStore(state => state.playFromList)
  const [busy, setBusy] = useState('')
  // Read the cache to find neighbours whose upload is already known, so the queue
  // can include them without a request.
  const client = useQueryClient()

  /*
    Play, with the rest of the list as the queue.

    Playing one track in isolation is why the tray's next/previous restarted the
    song: the queue held a single entry, so "next" had nowhere to go. Resolving the
    neighbouring rows costs one request each, so this stays bounded — a queue of a
    few dozen is enough for the controls to work, and the rest fills in as the
    user pages.
  */
  const play = async (song: CatalogSong, version: SongVersion, siblings: CatalogSong[]) => {
    if (busy) return
    setBusy(version.bvid)
    try {
      /*
        Build the queue from the rows already on screen.

        Each sibling needs its own upload resolved, and a song's best version is
        not known until that call returns — so the batch is bounded to keep the
        click from waiting on dozens of requests. Twenty-four covers what the
        next/previous controls need to feel like a player rather than a repeat
        button; the list can be paged for more.
      */
      /*
      /*
        Queue only what is already playable.

        The catalogue gives a song's name and artist but no Bilibili id — that comes
        from a per-song lookup. So a queue entry cannot be fabricated for a song that
        has not been resolved: the id would be a catalogue key, not a BV number, and
        the player reports `invalid_input` when it tries to open it.

        That rules out the two shortcuts tried before. Prefetching every row cost two
        requests per song (48 for a page of 24) and tripped Bilibili's limiter.
        Fabricating placeholders produced unplayable entries. What is left is the
        honest one: the queue holds the clicked song plus any sibling already
        resolved, and playing a song that is not yet in the queue resolves it then.
      */
      const detail = await getVideoParts(version.bvid)
      const clickedPart = pickVersionPart(detail, song)
      if (!clickedPart) throw new Error('这个视频没有可播放的分段')
      const clicked = labelTrackWithSong(toTrack(detail, clickedPart), song)
      /*
        Siblings whose best upload is already known — the ones played earlier in this
        session. They cost nothing to include and keep the transport buttons useful.
      */
      const known: typeof clicked[] = []
      for (const item of siblings) {
        if (item.id === song.id) continue
        const cached = client.getQueryData<{group: {versions: {bvid: string}[]; best: number} | null}>(
          accountQueryKey('song-versions', item.id)
        )
        const best = cached?.group?.versions[cached.group.best]
        if (!best) continue
        try {
          const parts = await getVideoParts(best.bvid)
          const part = parts.parts[0]
          if (part) known.push(labelTrackWithSong(toTrack(parts, part), item))
        } catch {
          /* an unresolvable neighbour is simply left out of the queue */
        }
        // A couple is enough to make the buttons work; more would reintroduce the
        // request burst this is fixing.
        if (known.length >= 2) break
      }
      const ordered = [clicked, ...known]

      await playFromList(ordered, clicked.id, {
        kind: 'video',
        title: song.name || version.title,
        collectionRef: version.bvid
      })
    } catch {
      // The row stays clickable; the player surfaces its own error state.
    } finally {
      setBusy('')
    }
  }

  return (
    <div hidden={!active} className="song-results-pane">
      <SongList
        query={query}
        onPlayVersion={(song, version, siblings) => void play(song, version, siblings)}
        onAddToPlaylist={(song, version) => chooseVideoPlaylist({bvid: version.bvid, title: song.name})}
        onDownload={(song, version) => {
          // A download needs a real Track, which needs the video's parts. Resolve
          // them first rather than handing the dialog an object it cannot use;
          // this is the same resolve-then-act order the video rows use.
          void (async () => {
            try {
              const detail = await getVideoParts(version.bvid)
              const part = pickVersionPart(detail, song)
              if (!part) return
              chooseDownload([toTrack(detail, part)])
            } catch {
              // The dialog simply does not open; the player reports nothing
              // because nothing was started.
            }
          })()
        }}
      />
    </div>
  )
}
