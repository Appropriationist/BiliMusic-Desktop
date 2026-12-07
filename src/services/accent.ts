/**
 * Accent colours.
 *
 * The app already routes its primary colour through one variable — `--cyan`, which
 * is really "the accent" whatever hue it happens to be. Every surface that matters
 * (play button, active tab, focus ring, progress fill, selection highlight) reads
 * that variable, so recolouring the app is a matter of setting it once rather than
 * touching each rule.
 *
 * Each accent ships both a dark and a light value: a cyan that reads on a dark
 * panel is too bright on a near-white one, and getting that wrong is what makes a
 * "theme" look like an accident. The pairs below are picked for contrast against
 * their own background, not by tinting one value lighter.
 */
import {create} from 'zustand'

export type AccentId = 'teal' | 'blue' | 'violet' | 'rose' | 'amber' | 'green'

export type Accent = {
  readonly id: AccentId
  readonly label: string
  /** The accent as it appears on a dark panel. */
  readonly dark: string
  /** The same accent adjusted for a light panel. */
  readonly light: string
}

export const accents: readonly Accent[] = [
  {id: 'teal', label: '青碧', dark: '#3fc4d4', light: '#087d91'},
  {id: 'blue', label: '海蓝', dark: '#5aa9f0', light: '#1f6fbf'},
  {id: 'violet', label: '紫罗兰', dark: '#a98cf5', light: '#6b4fd0'},
  {id: 'rose', label: '玫红', dark: '#f07aa0', light: '#c23f6b'},
  {id: 'amber', label: '琥珀', dark: '#f0b45a', light: '#b4741a'},
  {id: 'green', label: '青松', dark: '#5fd08a', light: '#1f8a4c'}
]

const STORAGE_KEY = 'bilimusic-accent'

function readAccent(): AccentId {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    return accents.some(accent => accent.id === value) ? (value as AccentId) : 'teal'
  } catch {
    return 'teal'
  }
}

/** The CSS variable names the accent is published under, per colour scheme. */
const darkVar = '--plugin-accent-dark'
const lightVar = '--plugin-accent-light'

/**
 * Publish the accent as CSS variables.
 *
 * Writing to `documentElement` rather than a stylesheet keeps this working for the
 * auxiliary windows too — the tray panel and the floating lyrics share the same
 * `:root`, so they follow the choice without their own plumbing.
 */
export function applyAccent(id: AccentId) {
  const accent = accents.find(entry => entry.id === id) ?? accents[0]
  const root = document.documentElement
  root.style.setProperty(darkVar, accent.dark)
  root.style.setProperty(lightVar, accent.light)
  // The plugin-facing name is the one the stylesheets already read; keep it in
  // step so a plugin theme and a user accent cannot disagree.
  root.style.setProperty('--plugin-accent', accent.dark)
}

export const useAccentStore = create<{accent: AccentId; setAccent: (id: AccentId) => void}>(() => ({
  accent: readAccent(),
  setAccent: id => {
    try {
      localStorage.setItem(STORAGE_KEY, id)
    } catch {
      /* the choice still applies to this session */
    }
    applyAccent(id)
    useAccentStore.setState({accent: id})
  }
}))

/** Apply the stored accent at boot, before the first paint of any themed surface. */
export function installAccent() {
  const {accent} = useAccentStore.getState()
  applyAccent(accent)
}
