// Keep in sync with src/domain/textScale.ts.
try {
  var storedTextScale = localStorage.getItem('bilimusic-text-scale')
  var textPercent = storedTextScale && storedTextScale.trim() ? Number(storedTextScale) : 100
  if (!isFinite(textPercent)) textPercent = 100
  textPercent = Math.min(1000, Math.max(50, Math.round(textPercent)))
  document.documentElement.style.setProperty('--text-scale', String(textPercent / 100))
} catch (_) {
  // The default CSS scale also works when storage is blocked.
}

// Paint the stored theme before the module loads. Keep this in sync with
// src/domain/theme.ts: a missing or unknown preference follows the system, and a
// `system` preference resolves through the media query when the WebView has one.
try {
  var preference = localStorage.getItem('bilimusic-theme')
  var theme = preference === 'light' || preference === 'dark' ? preference : 'system'
  if (typeof window.matchMedia === 'function') {
    var scheme = window.matchMedia('(prefers-color-scheme: dark)')
    // `matchMedia` reports 'not all' when the engine cannot answer; keep the
    // light side then, so the first paint matches resolveTheme's fallback.
    if (theme === 'system') theme = scheme.media !== 'not all' && scheme.matches ? 'dark' : 'light'
  } else if (theme === 'system') {
    theme = 'light'
  }
  document.documentElement.dataset.theme = theme
} catch (_) {
  // Stored theme lookup is best effort: blocked storage or matchMedia must not stop boot.
}

document.addEventListener('DOMContentLoaded', function () {
  var entry = document.querySelector('meta[name="bilimusic-android-entry"]')
  if (!entry) return
  var chromium = /(?:^|\s)Chrome\/(\d+)\./.exec(navigator.userAgent)
  if (chromium && Number(chromium[1]) >= 91) {
    var script = document.createElement('script')
    script.type = 'module'
    script.crossOrigin = 'anonymous'
    script.src = entry.content
    document.head.appendChild(script)
  } else {
    var splash = document.getElementById('app-bootstrap')
    splash.removeAttribute('aria-label')
    splash.setAttribute('data-webview-upgrade', '')
    document.getElementById('app-webview-upgrade').hidden = false
  }
})
