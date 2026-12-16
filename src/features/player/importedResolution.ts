import {inDesktopShell, listPlaylistTracks} from '../../services/desktopApi'
import {accountEpoch} from '../../services/accountScope'
import {bindImportedEntries, loadImportedEntries} from '../../services/importedEntries'
import {findImportMatch} from '../../services/playlistImport'
import {isImportRateLimit} from '../../services/playlistImportPolicy'
import {biliPauseMessage, biliRequestPause} from '../../services/biliRequestStatus'
import {commandErrorMessage} from '../../services/userErrors'
import type {ImportedEntriesSnapshot, ImportedEntry} from '../../domain/importedEntry'
import type {Track} from '../../domain/track'
import {inFlightImportMatch, prefetchedImportMatch} from './importMatchPrefetch'
import {setImportResolutionFailure} from './importResolutionState'
import {setImportedPlaybackResolver, type ImportedPlaybackOutcome} from './importedResolutionBridge'

const rateLimitMessage = (error: unknown, now = Date.now()) => {
  const pause = biliRequestPause(error)
  return pause ? biliPauseMessage(pause, now) : 'B 站暂时限制了搜索，请稍后重试或更换视频'
}

async function boundOutcome(entry: ImportedEntry, valid: () => boolean): Promise<ImportedPlaybackOutcome> {
  const tracks = await listPlaylistTracks(entry.playlistId)
  if (!valid()) return {kind: 'cancelled'}
  const track = tracks.find(value => value.id === entry.trackId)
  if (!track) return {kind: 'changed'}
  return {kind: 'matched', entry, track}
}

/**
 * Find a playable video for an unbound imported row and bind it, on first play.
 *
 * The entry is re-read before searching and again before binding: a manual
 * replacement, an automatic result from elsewhere, or a deletion always wins.
 * A prefetched choice (or its in-flight lookup) is reused instead of searching
 * the same song twice. Searches are fail-fast while the shared import request
 * policy is backed off, so playback never waits on a rate-limit timer.
 */
async function resolveTrack(entry: ImportedEntry, signal: AbortSignal): Promise<ImportedPlaybackOutcome> {
  const epoch = accountEpoch()
  const valid = () => !signal.aborted && epoch === accountEpoch()
  try {
    let snapshot: ImportedEntriesSnapshot = await loadImportedEntries(entry.playlistId)
    if (!valid()) return {kind: 'cancelled'}
    let current = snapshot.entries.find(value => value.entryId === entry.entryId)
    if (!current) return {kind: 'changed'}
    if (current.trackId) return boundOutcome(current, valid)

    let choice
    const cached = prefetchedImportMatch(current)
    if (cached?.missing) {
      setImportResolutionFailure(current.entryId, '没有找到匹配的视频，可点击更换视频')
      return {kind: 'unmatched', entry: current, message: '没有找到匹配的视频，请更换视频'}
    }
    if (cached?.choice) choice = cached.choice
    if (!choice) {
      const inFlight = inFlightImportMatch(current)
      if (inFlight) choice = await inFlight
      if (!valid()) return {kind: 'cancelled'}
      if (!choice) {
        choice = await findImportMatch(current.song, signal, true)
        if (!valid()) return {kind: 'cancelled'}
      }
    }
    if (!choice) {
      setImportResolutionFailure(current.entryId, '没有找到匹配的视频，可点击更换视频')
      return {kind: 'unmatched', entry: current, message: '没有找到匹配的视频，请更换视频'}
    }

    snapshot = await loadImportedEntries(entry.playlistId)
    if (!valid()) return {kind: 'cancelled'}
    const latest = snapshot.entries.find(value => value.entryId === entry.entryId)
    if (!latest) return {kind: 'changed'}
    if (latest.trackId) return boundOutcome(latest, valid)
    try {
      const bound = await bindImportedEntries(
        entry.playlistId,
        [{entryId: latest.entryId, expectedRevision: latest.revision, track: choice.track, mode: 'automatic'}],
        snapshot.session
      )
      if (!valid()) return {kind: 'cancelled'}
      const boundEntry = bound.entries.find(value => value.entryId === entry.entryId)
      if (!boundEntry?.trackId) return {kind: 'changed'}
      setImportResolutionFailure(entry.entryId)
      return {kind: 'matched', entry: boundEntry, track: choice.track}
    } catch (error) {
      if (!valid()) return {kind: 'cancelled'}
      const fresh = await loadImportedEntries(entry.playlistId)
      if (!valid()) return {kind: 'cancelled'}
      const after = fresh.entries.find(value => value.entryId === entry.entryId)
      if (!after) return {kind: 'changed'}
      if (after.trackId) return boundOutcome(after, valid)
      if (isImportRateLimit(error) || biliRequestPause(error)) {
        const message = rateLimitMessage(error)
        setImportResolutionFailure(entry.entryId, message)
        return {kind: 'unmatched', entry: after, message}
      }
      const message = commandErrorMessage(error, '暂时无法保存匹配结果，请重试或更换视频')
      setImportResolutionFailure(entry.entryId, message)
      return {kind: 'unmatched', entry: after, message}
    }
  } catch (error) {
    if (!valid()) return {kind: 'cancelled'}
    const limited = isImportRateLimit(error) || biliRequestPause(error)
    const message = limited ? rateLimitMessage(error) : commandErrorMessage(error, '暂时无法匹配这首歌，请重试或更换视频')
    setImportResolutionFailure(entry.entryId, message)
    return {kind: 'unmatched', entry, message}
  }
}

export function installImportedPlaybackResolution() {
  if (!inDesktopShell) return () => {}
  setImportedPlaybackResolver(resolveTrack)
  return () => setImportedPlaybackResolver(undefined as never)
}
