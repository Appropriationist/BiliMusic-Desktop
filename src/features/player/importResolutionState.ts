/** Ephemeral UI hints for imported rows waiting on a video match. */
const failures = new Map<string, string>()
const listeners = new Set<() => void>()
let version = 0

function notify() {
  version++
  for (const listener of listeners) listener()
}

export function importResolutionFailure(entryId: string) {
  return failures.get(entryId)
}
export function importResolutionVersion() {
  return version
}
export function setImportResolutionFailure(entryId: string, message?: string) {
  const previous = failures.get(entryId)
  if (message) {
    if (previous === message) return
    failures.set(entryId, message)
  } else {
    if (previous === undefined) return
    failures.delete(entryId)
  }
  notify()
}
export function clearImportResolutionFailures() {
  if (!failures.size) return
  failures.clear()
  notify()
}
export function subscribeImportResolutionFailures(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
if (typeof window !== 'undefined') window.addEventListener('bilimusic-account-changing', clearImportResolutionFailures)
