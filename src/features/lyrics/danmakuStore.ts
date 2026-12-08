/**
 * Danmaku display preferences, shared between the player bar and the lyrics view.
 *
 * The lyrics view used to own these as local component state, which meant the
 * only place to switch danmaku off was a panel you had to open first. Danmaku is
 * something people toggle while listening, so the switch belongs on the player
 * bar and both surfaces have to read and write the same values.
 *
 * Persistence stays in `localStorage` under the keys the lyrics view already
 * used, so an existing profile keeps its settings.
 */
import {create} from 'zustand'

const VISIBLE_KEY = 'danmakuVisible'
const SIZE_KEY = 'danmakuSize'
const OPACITY_KEY = 'danmakuOpacity'
const DENSITY_KEY = 'danmakuDensity'

/** Density is an index into the label list the lyrics view renders. */
export const DANMAKU_DENSITY_MIN = 0
export const DANMAKU_DENSITY_MAX = 3
const DANMAKU_DENSITY_DEFAULT = 3

const SIZE_DEFAULT = 1
const OPACITY_DEFAULT = 0.8

/**
 * Read a stored string, tolerating a platform with no `localStorage`.
 *
 * These run at module load, when the store is created. In a WebView there is always
 * a `localStorage`, but this module is also evaluated in tests and in any host that
 * imports it before the DOM exists — and a bare `localStorage.getItem` there throws
 * during import, which fails the whole module rather than one setting. Storage can
 * also be blocked outright, so the read has to survive that too.
 */
function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** Clamp a stored number into a usable range, falling back when unparsable. */
function readNumber(key: string, fallback: number, min: number, max: number): number {
  const stored = readStored(key)
  // `Number(null)` is 0, which would turn "never set" into a real value at the
  // bottom of the range. Absent is absent, not zero.
  if (stored === null) return fallback
  const raw = Number(stored)
  if (!Number.isFinite(raw)) return fallback
  return Math.min(max, Math.max(min, raw))
}

function readVisible(): boolean {
  // Danmaku is on unless it was explicitly turned off.
  return readStored(VISIBLE_KEY) !== 'false'
}

/** Write through, and never let a blocked storage throw out of a click handler. */
function persist(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Private mode and full quotas both make this fail; the session keeps working.
  }
}

type DanmakuState = {
  visible: boolean
  /** Text scale multiplier, 0.5–3. */
  size: number
  /** Overlay opacity, 0–1. */
  opacity: number
  /** Index into the density labels, 0–3. */
  density: number
  setVisible: (visible: boolean) => void
  toggleVisible: () => void
  setSize: (size: number) => void
  setOpacity: (opacity: number) => void
  setDensity: (density: number) => void
}

export const useDanmakuStore = create<DanmakuState>(set => ({
  visible: readVisible(),
  size: readNumber(SIZE_KEY, SIZE_DEFAULT, 0.5, 3),
  opacity: readNumber(OPACITY_KEY, OPACITY_DEFAULT, 0.1, 1),
  density: Math.round(
    readNumber(DENSITY_KEY, DANMAKU_DENSITY_DEFAULT, DANMAKU_DENSITY_MIN, DANMAKU_DENSITY_MAX)
  ),
  setVisible: visible => {
    persist(VISIBLE_KEY, String(visible))
    set({visible})
  },
  toggleVisible: () =>
    set(state => {
      persist(VISIBLE_KEY, String(!state.visible))
      return {visible: !state.visible}
    }),
  setSize: size => {
    persist(SIZE_KEY, String(size))
    set({size})
  },
  setOpacity: opacity => {
    persist(OPACITY_KEY, String(opacity))
    set({opacity})
  },
  setDensity: density => {
    const clamped = Math.round(
      Math.min(DANMAKU_DENSITY_MAX, Math.max(DANMAKU_DENSITY_MIN, density))
    )
    persist(DENSITY_KEY, String(clamped))
    set({density: clamped})
  }
}))

/** Current visibility, for callers outside React. */
export function danmakuVisible(): boolean {
  return useDanmakuStore.getState().visible
}
