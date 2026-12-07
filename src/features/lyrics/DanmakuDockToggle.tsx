/**
 * Danmaku on/off switch for the player bar.
 *
 * Danmaku only exists while the video surface is playing a real video, so the
 * switch is hidden the rest of the time: a control that cannot do anything is
 * worse than no control. It shares `useDanmakuStore` with the lyrics view, so
 * flipping it here updates the overlay and the panel immediately.
 */
import {MessageSquareText} from '../../shared/icons'
import {useDanmakuStore} from '../lyrics/danmakuStore'

export function DanmakuDockToggle({enabled = true}: {readonly enabled?: boolean}) {
  const visible = useDanmakuStore(state => state.visible)
  const toggle = useDanmakuStore(state => state.toggleVisible)
  if (!enabled) return null
  return (
    <button
      type="button"
      className={visible ? 'danmaku-dock-toggle active' : 'danmaku-dock-toggle'}
      aria-label={visible ? '关闭弹幕' : '开启弹幕'}
      aria-pressed={visible}
      title={visible ? '关闭弹幕' : '开启弹幕'}
      onClick={toggle}
    >
      <MessageSquareText size={18} />
    </button>
  )
}
