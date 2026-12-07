/**
 * Player wallpaper.
 *
 * The immersive player already has a background layer — `hero-ambient`, the blurred
 * album art behind the cover — so a wallpaper is that layer with a picture instead
 * of the artwork. Nothing else in the layout moves.
 *
 * The one thing that has to be right is legibility. Text, lyrics and controls sit
 * on top, so the image is dimmed and slightly desaturated by a fixed amount rather
 * than at full strength: a wallpaper that makes the lyrics unreadable is worse than
 * the plain background it replaced. The dimming is applied as a mask over the image
 * in CSS, not baked into the stored file, so the same picture works in light and
 * dark.
 */
import {create} from 'zustand'

const STORAGE_KEY = 'bilimusic-player-wallpaper'

export type Wallpaper = {
  /** `data:` URL of the picture, or `null` for the plain background. */
  readonly image: string | null
  /** `0`–`1`: how strongly the picture shows through. */
  readonly strength: number
}

/** Below this the picture is invisible; above it the lyrics stop being readable. */
export const MIN_STRENGTH = 0.15
export const MAX_STRENGTH = 0.55
const DEFAULT_STRENGTH = 0.32

/**
 * A picture can be large. The player only needs enough pixels for a blurred
 * backdrop, so the file is downscaled on the way in — a 4000px photo is 8 MB of
 * storage for something displayed at 30% opacity behind a blur.
 */
const MAX_EDGE = 1600

function readWallpaper(): Wallpaper {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {image: null, strength: DEFAULT_STRENGTH}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {image: null, strength: DEFAULT_STRENGTH}
    const value = parsed as Partial<Wallpaper>
    return {
      image: typeof value.image === 'string' && value.image.startsWith('data:image/') ? value.image : null,
      strength: clampStrength(value.strength)
    }
  } catch {
    return {image: null, strength: DEFAULT_STRENGTH}
  }
}

export function clampStrength(value: unknown): number {
  const number = typeof value === 'number' && Number.isFinite(value) ? value : DEFAULT_STRENGTH
  return Math.min(MAX_STRENGTH, Math.max(MIN_STRENGTH, number))
}

export const useWallpaperStore = create<{
  wallpaper: Wallpaper
  setImage: (image: string | null) => void
  setStrength: (strength: number) => void
}>((set, get) => ({
  wallpaper: readWallpaper(),
  setImage: image => {
    const next = {...get().wallpaper, image}
    persist(next)
    set({wallpaper: next})
  },
  setStrength: strength => {
    const next = {...get().wallpaper, strength: clampStrength(strength)}
    persist(next)
    set({wallpaper: next})
  }
}))

function persist(wallpaper: Wallpaper) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(wallpaper))
  } catch {
    // Storage is full: a wallpaper is not worth failing a settings interaction
    // over, and the choice still applies until the window closes.
  }
}

/**
 * Read a picture file and downscale it to something the player can use.
 *
 * Returns a `data:` URL. Rejects with a readable message when the file is not an
 * image, which the caller shows instead of a silent no-op.
 */
export function readWallpaperFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('请选择图片文件'))
      return
    }
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('无法读取这张图片'))
    reader.onload = () => {
      const source = typeof reader.result === 'string' ? reader.result : ''
      if (!source) {
        reject(new Error('无法读取这张图片'))
        return
      }
      const image = new Image()
      image.onerror = () => reject(new Error('这张图片无法解码'))
      image.onload = () => {
        const scale = Math.min(1, MAX_EDGE / Math.max(image.width, image.height))
        const width = Math.max(1, Math.round(image.width * scale))
        const height = Math.max(1, Math.round(image.height * scale))
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (!context) {
          // No canvas: hand back the original rather than nothing. It is larger
          // than it needs to be, but it is the picture the user chose.
          resolve(source)
          return
        }
        context.drawImage(image, 0, 0, width, height)
        try {
          // JPEG at 0.82: the layer is blurred and dimmed, so the difference from
          // PNG is invisible while the stored size drops by an order of magnitude.
          resolve(canvas.toDataURL('image/jpeg', 0.82))
        } catch {
          resolve(source)
        }
      }
      image.src = source
    }
    reader.readAsDataURL(file)
  })
}
