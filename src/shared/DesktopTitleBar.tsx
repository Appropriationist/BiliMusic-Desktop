import {useCallback, useEffect, useState} from 'react'
import {WindowResizeHandles} from './WindowResizeHandles'
import {Copy, Minus, Square, X} from './icons'
import {windowControlLabel, windowControlOrder, type WindowControl} from '../domain/windowChrome'
import {closeMainWindow, desktopChromePlatform, minimizeMainWindow, toggleMaximizeMainWindow, watchWindowExpanded} from '../services/desktopWindow'
import {applyCloseAction, CloseConfirmDialog, shouldAskOnClose} from '../features/settings/CloseConfirmDialog'

/**
 * Window controls, with one exception: close asks the first time.
 *
 * Everything else runs immediately. Close is the one action that can stop
 * playback, and it is the one place people mean different things, so it goes
 * through a confirmation until an answer is remembered.
 *
 * The answer is the backend's `closeToTray` setting — the same value the window's
 * own close handler reads. Asking it asynchronously is what keeps the button and
 * the settings switch from disagreeing: there is no second copy to fall out of
 * step with.
 */
function useWindowControl() {
  const [ask, setAsk] = useState(false)
  const close = useCallback(async () => {
    if (!shouldAskOnClose()) {
      // Already answered once: close and let the window handler apply the setting.
      const {closeMainWindow} = await import('../services/desktopWindow')
      await closeMainWindow()
      return
    }
    setAsk(true)
  }, [])
  const run = (action: WindowControl) => {
    if (action === 'minimize') void minimizeMainWindow().catch(() => undefined)
    else if (action === 'close') void close()
    else void toggleMaximizeMainWindow().catch(() => undefined)
  }
  return {run, ask, setAsk}
}

function controlIcon(action: WindowControl, expanded: boolean) {
  if (action === 'minimize') return <Minus size={16} />
  if (action === 'close') return <X size={16} />
  return expanded ? <Copy size={13} /> : <Square size={12} />
}

function DesktopWindowControls({expanded}: Readonly<{expanded: boolean}>) {
  const {run, ask, setAsk} = useWindowControl()
  return (
    <>
      <div className="desktop-window-controls" role="group" aria-label="窗口控制">
        {windowControlOrder.map(action => {
          const label = windowControlLabel(action, expanded)
          return (
            <button type="button" key={action} className="desktop-window-control" data-window-control={action} aria-label={label} title={label} onClick={() => run(action)}>
              <span className="desktop-window-control-glyph" aria-hidden="true">
                {controlIcon(action, expanded)}
              </span>
            </button>
          )
        })}
      </div>
      {ask && (
        <CloseConfirmDialog
          onCancel={() => setAsk(false)}
          onDecide={action => {
            setAsk(false)
            /*
              Write the setting, then close. The window's close handler reads the
              same setting, so this is the only place that decides whether the
              window hides or the app exits.
            */
            void applyCloseAction(action).catch(() => undefined)
          }}
        />
      )}
    </>
  )
}

export function DesktopTitleBar() {
  const [isMaximized, setIsMaximized] = useState(false)
  useEffect(() => {
    if (desktopChromePlatform !== 'macos') return watchWindowExpanded(setIsMaximized)
  }, [])

  return (
    <>
      <WindowResizeHandles isMaximized={isMaximized} />
      <header className="desktop-titlebar" data-desktop-titlebar="" data-platform={desktopChromePlatform}>
        <div className="desktop-titlebar-drag" data-tauri-drag-region aria-hidden="true" />
        {desktopChromePlatform !== 'macos' && <DesktopWindowControls expanded={isMaximized} />}
      </header>
    </>
  )
}
