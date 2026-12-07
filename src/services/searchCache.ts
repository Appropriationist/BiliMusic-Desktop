/**
 * Search result cache with a user-set size ceiling.
 *
 * A song search answer is a few kilobytes of JSON, so repeating a query should be
 * instant. Keeping them in `localStorage` costs nothing until it does not: a long
 * session with many queries grows without bound, and browsers cap the store
 * anyway (silently, by throwing). So the store is bounded by the user's own
 * choice and pruned least-recently-used first.
 *
 * Default is unlimited, per the product decision: search answers are tiny, and a
 * ceiling that surprises someone by dropping their history is worse than a few
 * megabytes of disk.
 */
import {create} from 'zustand'

const LIMIT_KEY = 'bilimusic-search-cache-limit-mb'
const ENTRY_PREFIX = 'bilimusic-search-entry:'
const INDEX_KEY = 'bilimusic-search-index'

/** `0` means no ceiling. */
const DEFAULT_LIMIT_MB = 0

type SearchCacheState = {
  /** Megabyte ceiling for cached search answers; `0` is unlimited. */
  limitMb: number
  /** Bytes currently held, as last measured. */
  usedBytes: number
  setLimitMb: (value: number) => void
  /** Measure the store and drop least-recently-used entries over the ceiling. */
  prune: () => void
  /** Delete every cached answer. */
  clear: () => void
}

type IndexEntry = {key: string; bytes: number; at: number}

function readLimit(): number {
  const raw = Number(localStorage.getItem(LIMIT_KEY))
  if (!Number.isFinite(raw) || raw < 0) return DEFAULT_LIMIT_MB
  // A ceiling above 1 GiB is a typo, not a choice; clamp rather than grow.
  return Math.min(1024, Math.round(raw))
}

function readIndex(): IndexEntry[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(INDEX_KEY) || '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (entry): entry is IndexEntry =>
        Boolean(entry) &&
        typeof entry === 'object' &&
        typeof (entry as IndexEntry).key === 'string' &&
        typeof (entry as IndexEntry).bytes === 'number' &&
        typeof (entry as IndexEntry).at === 'number'
    )
  } catch {
    return []
  }
}

function writeIndex(entries: IndexEntry[]) {
  try {
    localStorage.setItem(INDEX_KEY, JSON.stringify(entries))
  } catch {
    /* storage full: the prune below is the recovery path */
  }
}

export const useSearchCacheSettings = create<SearchCacheState>((set, get) => ({
  limitMb: readLimit(),
  usedBytes: readIndex().reduce((total, entry) => total + entry.bytes, 0),
  setLimitMb: value => {
    const limitMb = Math.min(1024, Math.max(0, Math.round(value)))
    try {
      localStorage.setItem(LIMIT_KEY, String(limitMb))
    } catch {
      /* best effort */
    }
    set({limitMb})
    get().prune()
  },
  prune: () => {
    let entries = readIndex()
    const limitMb = get().limitMb
    if (limitMb > 0) {
      const ceiling = limitMb * 1024 * 1024
      let total = entries.reduce((sum, entry) => sum + entry.bytes, 0)
      if (total > ceiling) {
        // Oldest first: the answers least likely to be asked again.
        entries.sort((a, b) => a.at - b.at)
        const kept: IndexEntry[] = []
        for (const entry of entries) {
          if (total > ceiling) {
            try {
              localStorage.removeItem(ENTRY_PREFIX + entry.key)
            } catch {
              /* ignore */
            }
            total -= entry.bytes
          } else {
            kept.push(entry)
          }
        }
        entries = kept
        writeIndex(entries)
      }
    }
    set({usedBytes: entries.reduce((sum, entry) => sum + entry.bytes, 0)})
  },
  clear: () => {
    for (const entry of readIndex()) {
      try {
        localStorage.removeItem(ENTRY_PREFIX + entry.key)
      } catch {
        /* ignore */
      }
    }
    writeIndex([])
    set({usedBytes: 0})
  }
}))

/** Read a cached answer, marking it as recently used. */
export function readCachedSearch<T>(key: string): T | undefined {
  try {
    const raw = localStorage.getItem(ENTRY_PREFIX + key)
    if (!raw) return undefined
    const entries = readIndex()
    const found = entries.find(entry => entry.key === key)
    if (found) {
      found.at = Date.now()
      writeIndex(entries)
    }
    return JSON.parse(raw) as T
  } catch {
    return undefined
  }
}

/** Store one answer, then prune if the ceiling was crossed. */
export function writeCachedSearch(key: string, value: unknown) {
  let text: string
  try {
    text = JSON.stringify(value)
  } catch {
    return
  }
  // `localStorage` counts UTF-16 units; two bytes per character is the honest
  // estimate for the ceiling arithmetic.
  const bytes = text.length * 2
  try {
    localStorage.setItem(ENTRY_PREFIX + key, text)
  } catch {
    // Full: prune and give up on this entry rather than throwing out of a query.
    useSearchCacheSettings.getState().prune()
    return
  }
  const entries = readIndex().filter(entry => entry.key !== key)
  entries.push({key, bytes, at: Date.now()})
  writeIndex(entries)
  const limitMb = useSearchCacheSettings.getState().limitMb
  if (limitMb > 0) {
    const total = entries.reduce((sum, entry) => sum + entry.bytes, 0)
    if (total > limitMb * 1024 * 1024) useSearchCacheSettings.getState().prune()
  }
}
