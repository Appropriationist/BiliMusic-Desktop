import {inDesktopShell} from '../../services/desktopApi'
import {accountEpoch} from '../../services/accountScope'
import {loadImportedEntries} from '../../services/importedEntries'
import type {ImportChoice} from '../../services/playlistImportModel'
import {findImportMatch, importSearchBlockedUntil} from '../../services/playlistImport'
import {isImportRateLimit} from '../../services/playlistImportPolicy'
import {biliPauseMessage, biliRequestPause} from '../../services/biliRequestStatus'
import type {ImportedEntry} from '../../domain/importedEntry'
import {setImportResolutionFailure} from './importResolutionState'

/**
 * A warmed match is never bound here: playback binds through the canonical
 * revision check so deletion, a manual choice or another device always wins.
 * The cache is keyed by entry revision, so replacing a video invalidates it.
 */
export type PrefetchedMatch = {choice?: ImportChoice; missing?: boolean}
const matches = new Map<string, PrefetchedMatch>()
const inFlight = new Map<string, Promise<ImportChoice | undefined>>()
const settleWaiters = new Map<string, (choice: ImportChoice | undefined) => void>()
let queue: Waiter[] = []
let timer: ReturnType<typeof setTimeout> | undefined
let active: AbortController | undefined
let running = false
let cooldownUntil = 0

type Waiter = {
  entry: ImportedEntry
  epoch: number
  signal: AbortSignal
  resolve: (choice: ImportChoice | undefined) => void
}

const keyOf = (entry: ImportedEntry) => `${entry.playlistId}\n${entry.entryId}\n${entry.revision}`

export function prefetchedImportMatch(entry: ImportedEntry): PrefetchedMatch | undefined {
  return matches.get(keyOf(entry))
}

/** The lookup already running for this entry revision, if any. */
export function inFlightImportMatch(entry: ImportedEntry): Promise<ImportChoice | undefined> | undefined {
  return inFlight.get(keyOf(entry))
}

function remember(key: string, value: PrefetchedMatch) {
  matches.set(key, value)
  // A playlist can hold up to 5000 entries. Keep a full list's warmed matches
  // available so background filling never evicts the song about to play.
  while (matches.size > 10_000) matches.delete(matches.keys().next().value!)
}

/** Clear the in-memory cache and stop queued background lookups. */
export function clearPrefetchedMatches() {
  matches.clear()
  for (const waiter of queue.splice(0)) waiter.resolve(undefined)
  for (const settle of settleWaiters.values()) settle(undefined)
  settleWaiters.clear()
  inFlight.clear()
  active?.abort()
  active = undefined
  clearTimeout(timer)
  timer = undefined
  cooldownUntil = 0
}

/** How many lookups are queued or in flight (tests and diagnostics). */
export function prefetchQueueLength() {
  return queue.length + inFlight.size
}

/** True while a rate limit stops background matching from dispatching. */
export function prefetchBackoffPending() {
  return cooldownUntil > Date.now()
}

/** When the rate-limit backoff ends, so the filler can resume without polling. */
export function prefetchRetryAt() {
  return cooldownUntil
}

/**
 * Warm one entry's match in the background, without binding it.
 *
 * Lookups run one at a time; the shared import policy paces search and detail
 * requests and backs off on rate limits. A rate limit settles the current
 * lookup, drops the rest of the queue, and stops new prefetch work until the
 * policy's backoff expires, so playing songs never floods Bilibili.
 */
export function prefetchImportMatch(entry: ImportedEntry, signal: AbortSignal): Promise<ImportChoice | undefined> {
  if (!inDesktopShell || entry.trackId) return Promise.resolve(undefined)
  if (signal.aborted || cooldownUntil > Date.now()) return Promise.resolve(undefined)
  const key = keyOf(entry)
  const cached = matches.get(key)
  if (cached) return Promise.resolve(cached.choice)
  const existing = inFlight.get(key)
  if (existing) return existing
  const epoch = accountEpoch()
  let settle!: (choice: ImportChoice | undefined) => void
  const promise = new Promise<ImportChoice | undefined>(resolve => {
    settle = choice => {
      if (inFlight.get(key) === promise) inFlight.delete(key)
      resolve(choice)
    }
  })
  inFlight.set(key, promise)
  settleWaiters.set(key, settle)
  queue.push({entry, epoch, signal, resolve: settle})
  void pump()
  return promise
}

function stopQueue() {
  for (const waiter of queue.splice(0)) {
    settleWaiters.delete(keyOf(waiter.entry))
    waiter.resolve(undefined)
  }
}

async function pump() {
  if (running) return
  running = true
  try {
    while (queue.length) {
      if (cooldownUntil > Date.now()) {
        stopQueue()
        break
      }
      const waiter = queue.shift()!
      if (waiter.signal.aborted || waiter.epoch !== accountEpoch()) {
        settleWaiters.delete(keyOf(waiter.entry))
        waiter.resolve(undefined)
        continue
      }
      const control = new AbortController()
      active = control
      const cancel = () => control.abort()
      waiter.signal.addEventListener('abort', cancel, {once: true})
      let limited = false
      try {
        const result = await lookup(waiter.entry, control.signal, waiter.epoch)
        limited = result === 'limited'
        waiter.resolve(result === 'limited' ? undefined : result)
      } catch {
        waiter.resolve(undefined)
      } finally {
        settleWaiters.delete(keyOf(waiter.entry))
        waiter.signal.removeEventListener('abort', cancel)
        active = undefined
      }
      if (limited) {
        // The shared policy or the native Retry-After holds the backoff; do
        // not keep polling it.
        cooldownUntil = Math.max(cooldownUntil, importSearchBlockedUntil(), Date.now() + 5_000)
        stopQueue()
        break
      }
    }
  } finally {
    running = false
    timer = undefined
  }
}

async function lookup(entry: ImportedEntry, signal: AbortSignal, epoch: number): Promise<ImportChoice | undefined | 'limited'> {
  const key = keyOf(entry)
  const snapshot = await loadImportedEntries(entry.playlistId)
  if (signal.aborted || epoch !== accountEpoch()) return undefined
  const current = snapshot.entries.find(value => value.entryId === entry.entryId)
  if (!current || current.trackId || current.revision !== entry.revision) return undefined
  try {
    // Fail fast while rate-limited; normal 3s pacing still applies otherwise.
    const choice = await findImportMatch(current.song, signal, true)
    if (signal.aborted || epoch !== accountEpoch()) return undefined
    if (choice) {
      remember(key, {choice})
      setImportResolutionFailure(current.entryId)
    } else {
      remember(key, {missing: true})
    }
    return choice
  } catch (error) {
    if (signal.aborted || epoch !== accountEpoch()) return undefined
    const pause = biliRequestPause(error)
    if (isImportRateLimit(error) || pause) {
      if (pause?.retryAt) {
        // The native layer knows when the block lifts; honour it instead of
        // retrying on a short client timer.
        cooldownUntil = Math.max(cooldownUntil, pause.retryAt)
        setImportResolutionFailure(current.entryId, biliPauseMessage(pause))
      } else if (pause) {
        // Verification/login required: background matching stops until the
        // account changes or playback triggers a fresh attempt.
        cooldownUntil = Math.max(cooldownUntil, Date.now() + 6 * 60 * 60_000)
        setImportResolutionFailure(current.entryId, biliPauseMessage(pause))
      } else {
        setImportResolutionFailure(current.entryId, 'B 站暂时限制了搜索，稍后再试')
      }
      return 'limited'
    }
    return undefined
  }
}

if (typeof window !== 'undefined') window.addEventListener('bilimusic-account-changing', clearPrefetchedMatches)
