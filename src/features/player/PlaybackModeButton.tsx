/**
 * Playback mode: a button that opens a menu, rather than a cycling toggle.
 *
 * Cycling through four states by clicking is only discoverable if you already
 * know the order, and it never shows what the other choices are. A menu names
 * all four at once and marks the current one, which is what every music player
 * with this control does.
 *
 * The store keeps `cyclePlaybackMode` because the tray and the mobile layouts
 * still drive it; this component sets the mode directly instead.
 */
import {useEffect, useRef, useState} from 'react'
import {ListOrdered, Repeat2, Repeat1, Shuffle} from '../../shared/icons'
import {TouchOptions} from '../../shared/TouchOptions'
import {usePlayerStore, type RepeatMode} from './playerStore'

type Mode = 'order' | 'all' | 'one' | 'shuffle'

const modes: {id: Mode; label: string; Icon: typeof ListOrdered}[] = [
  {id: 'shuffle', label: '随机播放', Icon: Shuffle},
  {id: 'order', label: '顺序播放', Icon: ListOrdered},
  {id: 'one', label: '单曲循环', Icon: Repeat1},
  {id: 'all', label: '列表循环', Icon: Repeat2}
]

/** Resolve the store's two fields into the single mode the menu shows. */
function currentMode(shuffled: boolean, repeat: RepeatMode): Mode {
  if (shuffled) return 'shuffle'
  if (repeat === 'one') return 'one'
  if (repeat === 'all') return 'all'
  return 'order'
}

export function PlaybackModeButton() {
  const shuffled = usePlayerStore(state => state.shuffled)
  const repeat = usePlayerStore(state => state.repeatMode)
  // Setting the two fields directly is what cyclePlaybackMode does internally;
  // going through it would advance to the next mode instead of the picked one.
  const applyMode = usePlayerStore(state => state.setPlaybackMode)
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  const mode = currentMode(shuffled, repeat)
  const current = modes.find(entry => entry.id === mode) ?? modes[1]
  const Icon = current.Icon

  // Close on outside click and on Escape, like any other popover in the app.
  useEffect(() => {
    if (!open) return
    const onPointer = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="playback-mode-menu" ref={root}>
      <button
        className={open ? 'playback-mode active' : 'playback-mode'}
        aria-label={`播放模式：${current.label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={current.label}
        onClick={() => setOpen(value => !value)}
      >
        <Icon size={18} />
      </button>
      {open && (
        <div className="playback-mode-popover" role="menu" aria-label="播放模式">
          {modes.map(entry => {
            const ItemIcon = entry.Icon
            const selected = entry.id === mode
            return (
              <button
                key={entry.id}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                className={selected ? 'playback-mode-item active' : 'playback-mode-item'}
                onClick={() => {
                  applyMode(entry.id)
                  setOpen(false)
                }}
              >
                <ItemIcon size={16} />
                <span>{entry.label}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

const playbackModeOptions: {value: Mode; label: string}[] = [
  {value: 'order', label: '顺序播放'},
  {value: 'all', label: '列表循环'},
  {value: 'one', label: '单曲循环'},
  {value: 'shuffle', label: '随机播放'}
]

/**
 * The same choices as the dock popover, written for touch settings sheets.
 *
 * The phone dock only keeps play and queue visible; without this the mode was
 * effectively unreachable on a compact phone. The current value is shown on
 * the row so opening the sheet is never needed just to check the mode.
 */
export function PlaybackModeOption() {
  const shuffled = usePlayerStore(state => state.shuffled)
  const repeat = usePlayerStore(state => state.repeatMode)
  const applyMode = usePlayerStore(state => state.setPlaybackMode)
  const mode = currentMode(shuffled, repeat)
  return (
    <TouchOptions
      icon={<ListOrdered size={17} />}
      label="播放模式"
      selected={mode}
      options={playbackModeOptions}
      onChange={value => applyMode(value as Mode)}
    />
  )
}
