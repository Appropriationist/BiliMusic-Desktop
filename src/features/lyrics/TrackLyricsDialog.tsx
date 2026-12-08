import {useQuery, useQueryClient} from '@tanstack/react-query'
import {useEffect, useRef, useState} from 'react'
import type {Track} from '../../domain/track'
import {lyricsWereCleared, type LyricCandidate, type StoredLyrics} from '../../domain/lyrics'
import {hasTimedLyrics} from '../../domain/lrc'
import type {SongQuery} from '../../domain/songIdentity'
import {chooseAutomaticLyrics} from '../../domain/automaticLyrics'
import {useMatchMetadataPreference} from './useMatchMetadataPreference'
import {accountEpoch} from '../../services/accountScope'
import {clearStoredLyrics, commandErrorMessage, getStoredLyrics, searchLyrics} from '../../services/desktopApi'
import {rankLyricCandidates} from '../../services/musicMatchRanking'
import {accountQueryKey} from '../../services/queryKeys'
import {isMobile} from '../../services/platform'
import {lyricSearchQuery, rememberLyricSearchQuery} from './lyricSearchQuery'
import {searchPluginLyrics, useLyricProviders} from '../plugins/lyricProviders'
import {LyricsChooser} from './LyricsChooser'
import {saveTrackLyrics} from './saveTrackLyrics'

export function TrackLyricsDialog({track, stored: currentSelection, onClose, onSaved}: {readonly track: Track; readonly stored?: StoredLyrics | null; readonly onClose: () => void; readonly onSaved?: (lyrics: StoredLyrics) => void}) {
  const client = useQueryClient(),
    epoch = useRef(accountEpoch()).current
  const [query, setQuery] = useState(() => lyricSearchQuery(track, epoch))
  const {title, artist} = query
  const [manualOpen, setManualOpen] = useState(false),
    [manualText, setManualText] = useState('')
  const providers = useLyricProviders()
  const [source, setSource] = useState('')
  const [results, setResults] = useState<LyricCandidate[]>([])
  const [searched, setSearched] = useState(false),
    [loading, setLoading] = useState(false),
    [saving, setSaving] = useState(false)
  // The same preference the chooser's checkbox reads and writes, so an automatic
  // apply behaves exactly like a manual pick with that box in the same state.
  const [matchMetadata] = useMatchMetadataPreference()
  const [error, setError] = useState(''),
    [searchWarning, setSearchWarning] = useState('')
  const pending = useRef(false),
    request = useRef(0),
    alive = useRef(true),
    autoApplied = useRef(false)
  const snapshot = useQuery({
    queryKey: accountQueryKey('lyric-editor', track.id),
    queryFn: () => getStoredLyrics(track.id),
    networkMode: 'always',
    enabled: currentSelection === undefined,
    staleTime: 0,
    retry: false
  })
  const stored = currentSelection !== undefined ? currentSelection : (snapshot.data ?? null)
  const warning = searchWarning || (stored && !stored.rawText && !lyricsWereCleared(stored) ? (stored.provider === 'local' ? '请在本机重新导入歌词正文。' : '暂未获取到歌词正文，可重新匹配。') : '')
  const valid = () => alive.current && epoch === accountEpoch()
  const search = async () => {
    const operation = ++request.current
    const applies = () => valid() && request.current === operation
    setLoading(true)
    setSearched(true)
    setError('')
    setSearchWarning('')
    try {
      const provider = providers.find(item => item.key === source)
      if (provider) {
        const found = await searchPluginLyrics(provider, title.trim(), artist.trim(), track.durationSeconds)
        if (!applies()) return
        const ranked = rankLyricCandidates(found, title, artist, track.durationSeconds)
        setResults(ranked)
        await autoApply(ranked, applies)
        return
      }
      const result = await searchLyrics(title.trim(), artist.trim() || undefined, true)
      if (!applies()) return
      const ranked = rankLyricCandidates(result.candidates, title, artist, track.durationSeconds)
      setResults(ranked)
      setSearchWarning(result.warning || '')
      await autoApply(ranked, applies)
    } catch (cause) {
      if (applies()) {
        setResults([])
        setError(commandErrorMessage(cause))
      }
    } finally {
      if (applies()) setLoading(false)
    }
  }
  /**
   * Apply the obvious candidate without asking.
   *
   * The dialog exists to get lyrics onto a track, so when the search already found
   * the right record there is nothing to decide — making the user press a button to
   * confirm "yes, those are the lyrics" is a step that adds nothing. The bar for
   * "obvious" is `chooseAutomaticLyrics`, the same rule batch matching uses: exact
   * title, matching artist, duration within a small tolerance. Anything less
   * confident stays a list, because a wrong lyric silently applied is worse than
   * one more click.
   */
  /*
    Declared with `function` rather than `const` so it is hoisted.

    `search` above needs it, and `choose`/`save` below define what it calls; a
    `const` arrow would be in the temporal dead zone at the point of use and throw
    the first time a search ran.
  */
  async function autoApply(ranked: LyricCandidate[], applies: () => boolean) {
    // Only on the first search for this dialog. After the user has changed a field
    // or pressed search again, they are asking to see options, not for a decision.
    if (autoApplied.current) return
    const chosen = chooseAutomaticLyrics(track, ranked, {title: title.trim(), artist: artist.trim()})
    if (!chosen || !applies()) return
    autoApplied.current = true
    try {
      /*
        Respect the user's metadata preference, the same one the checkbox in the
        chooser writes. Auto-applying lyrics must not quietly do something the
        manual path would not: if the box is unticked, only the lyrics are stored.
      */
      await choose(chosen, matchMetadata)
    } catch (cause) {
      // The list is already on screen; a failed auto-apply just means the user
      // picks from it, which is where they would have been anyway.
      if (applies()) setError(commandErrorMessage(cause))
    }
  }
  useEffect(() => {
    alive.current = true
    /*
      Search immediately when the dialog opens.

      It used to auto-search only on mobile; on desktop the user was shown an empty
      box and a button, and had to press it to find out whether lyrics existed. The
      dialog is opened to get lyrics, so the search it would run on that press is
      the one thing it should do without being asked. The fields are filled from the
      track's identity (catalogue name and artist when known), so the query is
      already the right one.
    */
    if (title.trim() || artist.trim()) void search()
    const leave = () => {
      ++request.current
      onClose()
    }
    window.addEventListener('bilimusic-account-changing', leave)
    return () => {
      alive.current = false
      ++request.current
      window.removeEventListener('bilimusic-account-changing', leave)
    }
  }, [])

  const save = async (work: () => Promise<StoredLyrics | undefined>, selectedQuery?: SongQuery) => {
    if (pending.current || !valid()) return
    pending.current = true
    ++request.current
    setSaving(true)
    setLoading(false)
    setError('')
    try {
      const value = await work()
      if (value && valid()) {
        if (selectedQuery) rememberLyricSearchQuery(track, epoch, selectedQuery)
        const key = accountQueryKey('lyric-editor', track.id)
        void client.cancelQueries({queryKey: key, exact: true}, {revert: false})
        client.setQueryData(key, value)
        onSaved?.(value)
        onClose()
      }
    } catch (cause) {
      if (valid()) setError(commandErrorMessage(cause))
    } finally {
      pending.current = false
      if (valid()) setSaving(false)
    }
  }
  const choose = (candidate: LyricCandidate, updateMetadata: boolean) => save(() => saveTrackLyrics(track, candidate, updateMetadata, client, valid), candidate.provider === 'local' ? undefined : query)
  const importLyrics = () => {
    const text = manualText.trim()
    if (!text) return Promise.resolve()
    return choose(
      {
        provider: 'local',
        id: 0,
        trackName: track.title,
        artistName: track.artist || '',
        albumName: track.album || '',
        duration: track.durationSeconds,
        instrumental: false,
        ...(hasTimedLyrics(text) ? {syncedLyrics: text} : {plainLyrics: text})
      },
      false
    )
  }
  return (
    <LyricsChooser
      title={title}
      artist={artist}
      onTitle={title => setQuery(previous => ({...previous, title}))}
      onArtist={artist => setQuery(previous => ({...previous, artist}))}
      loading={loading}
      searched={searched}
      error={error || (snapshot.error ? commandErrorMessage(snapshot.error) : '')}
      warning={warning}
      candidates={results}
      sources={providers}
      activeSource={providers.some(item => item.key === source) ? source : ''}
      onSource={value => {
        ++request.current
        setSource(value)
        setResults([])
        setLoading(false)
        setSearched(false)
        setError('')
        setSearchWarning('')
      }}
      stored={stored}
      saving={saving}
      onSearch={search}
      onChoose={choose}
      onClose={() => {
        if (!pending.current) onClose()
      }}
      onClear={() => {
        if (stored) void save(() => clearStoredLyrics(stored))
      }}
      manualOpen={manualOpen}
      onManualOpen={setManualOpen}
      manualText={manualText}
      onManualText={setManualText}
      onImport={importLyrics}
    />
  )
}
