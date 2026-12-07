import {useEffect, useState} from 'react'
import {invoke} from '@tauri-apps/api/core'
import {PanelBottomClose} from '../../shared/icons'
import {inDesktopShell, commandErrorMessage} from '../../services/desktopApi'
import {isMobile} from '../../services/platform'
import {closeAnswered, forgetCloseAction} from './CloseConfirmDialog'

export function WindowCloseSettings() {
  /*
    One setting, shown once.

    The switch below *is* the answer the close button follows — it is the same
    `closeToTray` value the window handler reads. An earlier version showed a
    second, independently remembered answer underneath, which could contradict the
    switch and was the reason the button sometimes quit with the switch on.
  */
  const [answered, setAnswered] = useState(() => closeAnswered())
  const [enabled, setEnabled] = useState(false),
    [busy, setBusy] = useState(true),
    [error, setError] = useState('')
  const available = inDesktopShell && !isMobile && /Windows/i.test(navigator.userAgent)
  useEffect(() => {
    if (available)
      void invoke<boolean>('window_close_to_tray')
        .then(setEnabled)
        .catch(e => setError(commandErrorMessage(e)))
        .finally(() => setBusy(false))
  }, [available])
  if (!available) return null
  const toggle = async () => {
    setBusy(true)
    setError('')
    try {
      setEnabled(await invoke<boolean>('window_close_to_tray', {enabled: !enabled}))
    } catch (e) {
      setError(commandErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="settings-card">
        <div className="settings-icon">
          <PanelBottomClose />
        </div>
        <div>
          <strong id="close-to-tray-label">关闭时最小化到托盘</strong>
          <small>关闭窗口后继续播放，可从托盘重新打开</small>
        </div>
        <button type="button" className="auto-resume-switch" role="switch" aria-labelledby="close-to-tray-label" aria-checked={enabled} disabled={busy} onClick={() => void toggle()}>
          <span aria-hidden="true" />
        </button>
      </div>
      {/*
        A way back to the question.

        Without it, someone who answered once would never see the dialog again and
        would think the button is broken. The label names the switch above, because
        that switch is the answer — there is no second value to report.
      */}
      {answered && (
        <div className="settings-card">
          <div className="settings-icon">
            <PanelBottomClose />
          </div>
          <div>
            <strong>下次关闭时重新询问</strong>
            <small>当前行为：{enabled ? '最小化到托盘' : '退出程序'}</small>
          </div>
          <button
            type="button"
            className="ui-btn ui-btn-secondary"
            onClick={() => {
              forgetCloseAction()
              setAnswered(false)
            }}
          >
            重新询问
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="settings-error">
          {error}
        </p>
      )}
    </>
  )
}
