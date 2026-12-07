/**
 * What the close button should do.
 *
 * There is exactly one source of truth: the backend's `closeToTray` setting. It is
 * what the window's own close handler reads, so it is also what the button must
 * follow — an earlier version kept a separate `localStorage` answer for the
 * button, and the two disagreed: the settings switch could say "最小化到托盘"
 * while the button still quit, because it was obeying its own remembered answer.
 *
 * The dialog now writes that one setting and nothing else. "Ask again" clears the
 * marker that says the question has been answered, so the next close asks.
 */
import {useEffect, useRef, useState} from 'react'
import {invoke} from '@tauri-apps/api/core'
import {PanelBottomClose, Power} from '../../shared/icons'
import {commandErrorMessage, inDesktopShell} from '../../services/desktopApi'

/** The answers, and `null` for "ask next time". */
export type CloseAction = 'tray' | 'quit' | null

/** Marks that the close question has been answered, so it is not asked again. */
const ANSWERED_KEY = 'bilimusic-close-answered'

/** Whether the close button should ask. */
export function shouldAskOnClose(): boolean {
  try {
    return localStorage.getItem(ANSWERED_KEY) !== '1'
  } catch {
    return true
  }
}

function markAnswered() {
  try {
    localStorage.setItem(ANSWERED_KEY, '1')
  } catch {
    /* the answer still applies to this session */
  }
}

/** Make the close button ask again on the next close. */
export function forgetCloseAction() {
  try {
    localStorage.removeItem(ANSWERED_KEY)
  } catch {
    /* ignore */
  }
}

/**
 * The current answer, read from the one setting that decides it.
 *
 * `null` while the answer is unknown (the invoke has not returned), which the
 * caller treats as "do not ask again yet" rather than guessing.
 */
export async function readCloseAction(): Promise<CloseAction> {
  if (!inDesktopShell) return null
  try {
    const toTray = await invoke<boolean>('window_close_to_tray')
    return toTray ? 'tray' : 'quit'
  } catch {
    return null
  }
}

/** Read the answered marker for the settings row. */
export function closeAnswered(): boolean {
  return !shouldAskOnClose()
}

/**
 * Apply a close decision by writing the single setting the window handler reads.
 *
 * Both answers go through `window_close_to_tray`, so there is one definition of
 * what closing means and no second place to disagree with it.
 */
export async function applyCloseAction(action: Exclude<CloseAction, null>) {
  await invoke('window_close_to_tray', {enabled: action === 'tray'})
  markAnswered()
  const {closeMainWindow} = await import('../../services/desktopWindow')
  await closeMainWindow()
}

/** The remembered answer as a label, for the settings row. */
export function closeActionLabel(action: CloseAction): string {
  if (action === 'tray') return '最小化到托盘'
  if (action === 'quit') return '退出程序'
  return '未设置'
}

export function CloseConfirmDialog({
  onCancel,
  onDecide
}: {
  readonly onCancel: () => void
  readonly onDecide: (action: Exclude<CloseAction, null>) => void
}) {
  const [remember, setRemember] = useState(true)
  const first = useRef<HTMLButtonElement>(null)

  // Focus the safe choice, and let Escape back out — the same contract as every
  // other dialog in the app.
  useEffect(() => {
    first.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  return (
    <div className="close-confirm-backdrop" role="presentation" onMouseDown={event => event.target === event.currentTarget && onCancel()}>
      <div className="close-confirm" role="dialog" aria-modal="true" aria-labelledby="close-confirm-title">
        <h2 id="close-confirm-title">要关闭 BiliMusic 吗？</h2>
        <p>最小化会继续播放，可以从托盘恢复；退出会完全关闭程序。</p>
        <div className="close-confirm-choices">
          <button ref={first} type="button" className="close-confirm-option" onClick={() => onDecide('tray')}>
            <span className="close-confirm-icon">
              <PanelBottomClose size={18} />
            </span>
            <span>
              <strong>最小化到托盘</strong>
              <small>音乐继续播放</small>
            </span>
          </button>
          <button type="button" className="close-confirm-option danger" onClick={() => onDecide('quit')}>
            <span className="close-confirm-icon">
              <Power size={18} />
            </span>
            <span>
              <strong>退出程序</strong>
              <small>停止播放并关闭</small>
            </span>
          </button>
        </div>
        <label className="close-confirm-remember">
          <input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} />
          <span>记住我的选择，下次不再询问</span>
        </label>
        <p className="close-confirm-hint">之后可以在「设置 · 关闭行为」里改回来。</p>
        <button type="button" className="close-confirm-cancel" onClick={onCancel}>
          取消
        </button>
      </div>
    </div>
  )
}

/**
 * Write a close decision without closing the window.
 *
 * Used by the dialog path, where the caller decides when to actually close, and by
 * the settings page when it changes the same setting.
 */
export async function rememberCloseAction(action: Exclude<CloseAction, null>, remember = true) {
  await invoke('window_close_to_tray', {enabled: action === 'tray'})
  if (remember) markAnswered()
  else forgetCloseAction()
}

/** Surface an error message from a failed close action. */
export function closeActionError(cause: unknown): string {
  return commandErrorMessage(cause)
}
