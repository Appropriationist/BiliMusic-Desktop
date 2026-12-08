import './shared/runtimeCompatibility'
import {retryOnceUnlessBiliPaused} from './services/biliRequestStatus'
import './styles/components/content-visibility.css'
import {installAccountQueryScope} from './services/queryKeys'
import {FloatingLyricsUnlockWindow} from './features/lyrics/FloatingLyricsUnlockWindow'
import {SubtitleController} from './features/lyrics/useBiliSubtitles'
import {FloatingLyricsWindow} from './features/lyrics/FloatingLyricsWindow'
import {installAuxiliaryIconTheme} from './services/extensionIconTheme'
import {installTextScale} from './services/textScale'
import {installMainWindowRuntime} from './app/mainWindowRuntime'
import {installAccent} from './services/accent'
import {ErrorBoundary} from './shared/ErrorBoundary'
import {StrictMode, useEffect} from 'react'
import {installStartupDiagnostics} from './services/diagnostics'
import {createRoot} from 'react-dom/client'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {App} from './app/App'
import {isAndroid, isIOS, isOHOS, isMobile} from './services/platform'
import {installOHOSWindowInsets} from './services/immersiveWindow'
import {installOverlayBack} from './shared/overlayStack'
import {installMobileKeyboard} from './shared/mobileKeyboard'
import {installMobileGestures} from './shared/mobileGestures'
import {TrayPlayer} from './features/player/TrayPlayer'
import './styles/global.css'
import './styles/theme.css'
import './styles/safe-area.css'
import './styles/mobile.css'
import './styles/immersive.css'
import './styles/comments.css'
import './features/video/video-description.css'

document.documentElement.dataset.platform = isOHOS ? 'ohos' : isIOS ? 'ios' : isAndroid ? 'android' : 'desktop'
document.documentElement.dataset.layout = isMobile ? 'mobile' : 'desktop'
installMobileGestures()
installMobileKeyboard()
installOverlayBack()
const windowLayoutReady = isOHOS ? installOHOSWindowInsets() : undefined

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: retryOnceUnlessBiliPaused,
      refetchOnWindowFocus: false
    }
  }
})

const floatingMode = new URLSearchParams(location.search).get('window')
const floating = !isMobile && (floatingMode === 'lyrics' || floatingMode === 'lyrics-unlock')
const tray = !isMobile && floatingMode === 'tray'
if (tray) {
  document.documentElement.dataset.auxWindow = 'tray'
  document.getElementById('app-bootstrap')?.remove()
}
const diagnoseReady = !floating && !tray ? installStartupDiagnostics() : undefined
function DiagnosticBoot() {
  useEffect(() => {
    diagnoseReady?.()
  }, [])
  return null
}
const stopTextScale = installTextScale()
import.meta.hot?.dispose(stopTextScale)
const stopRuntime = floating || tray ? installAccountQueryScope(queryClient) : installMainWindowRuntime(queryClient)
// Applies the stored accent to `:root` before anything themed is painted. Runs for
// the auxiliary windows too, so the tray panel and the floating lyrics follow the
// user's choice without their own plumbing.
installAccent()
const stopAuxiliaryIcons = floating || tray ? installAuxiliaryIconTheme() : undefined
if (stopAuxiliaryIcons) import.meta.hot?.dispose(stopAuxiliaryIcons)
import.meta.hot?.dispose(stopRuntime)
function mount() {
  /*
    Every window gets a boundary, not just the main one.

    The tray panel and the floating lyrics are separate documents; a crash there
    leaves an invisible or frozen window with no way to tell what happened, which
    reads as "the tray stopped working". The boundary is the only thing in each
    document that can turn that into a message.
  */
  const windowLabel = tray ? '托盘面板' : floating ? '桌面歌词' : undefined
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary label={windowLabel}>
        <QueryClientProvider client={queryClient}>
          {tray ? (
            <TrayPlayer />
          ) : floating ? (
            floatingMode === 'lyrics-unlock' ? (
              <FloatingLyricsUnlockWindow />
            ) : (
              <FloatingLyricsWindow />
            )
          ) : (
            <>
              <SubtitleController />
              <App />
              <DiagnosticBoot />
            </>
          )}
        </QueryClientProvider>
      </ErrorBoundary>
    </StrictMode>
  )
}

if (windowLayoutReady) void windowLayoutReady.then(mount)
else mount()

import './styles/collections.css'
import './shared/video-result.css'
import './styles/downloads.css'

import './styles/mobile-pages.css'

import './styles/media-features.css'

import './styles/queue.css'
import './styles/playlist-import.css'

import './styles/recommendations.css'
import './styles/mini-player.css'
import './styles/playback-cache.css'
import './styles/search-suggestions.css'
import './styles/editor-polish.css'

import './styles/list-toolbar.css'

import './styles/interaction-motion.css'
import './styles/tablet.css'
import './styles/controls.css'
import './features/chapters/chapters.css'
import './features/comments/chapterEditor.css'

import './features/settings/diagnostics.css'

// Reserve the desktop window controls' space after applying the page layouts.
import './styles/desktop-titlebar.css'
import './styles/extension-theme.css'
