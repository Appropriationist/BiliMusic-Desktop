import {useLayoutEffect, useRef, type RefObject} from 'react'

function scrollToCurrentRow(host: HTMLElement | null, rowId: string, manual = false) {
  const row = host?.querySelector<HTMLElement>(`[data-current-row="${CSS.escape(rowId)}"]`)
  const scroller = row?.closest<HTMLElement>('.queue-list, .mobile-page-content, .stage-scroll, .collection-dialog, .large-dialog, .large-main')
  if (!row || !scroller?.clientHeight || !row.getClientRects().length) return false
  const viewport = scroller.getBoundingClientRect()
  const bounds = row.getBoundingClientRect()
  const toolbar = row.closest('.library-view')?.querySelector('.playlist-sticky-toolbar') ?? scroller.querySelector('.large-queue-tools, .large-playlist-heading')
  const top = Math.min(viewport.bottom, Math.max(viewport.top, toolbar?.getBoundingClientRect().bottom ?? viewport.top))
  if (manual || bounds.top < top + 8 || bounds.bottom > viewport.bottom - 8) {
    const offset = bounds.top - top - (viewport.bottom - top - row.offsetHeight) / 2
    if (manual && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      scroller.scrollTo({top: scroller.scrollTop + offset, behavior: 'smooth'})
      row.classList.remove('located-current-row')
      if (row.offsetWidth) row.classList.add('located-current-row')
    } else {
      scroller.scrollTop += offset
    }
  }
  return true
}

export function useLocateCurrentRow(root: RefObject<HTMLElement | null>, open: boolean, rowId?: string, keepLocation = false) {
  const located = useRef(false)
  const manualFrame = useRef(0)
  const locateTimer = useRef<number | undefined>(undefined)
  useLayoutEffect(
    () => () => {
      cancelAnimationFrame(manualFrame.current)
      if (locateTimer.current !== undefined && typeof window !== 'undefined') window.clearTimeout(locateTimer.current)
    },
    [root]
  )
  useLayoutEffect(() => {
    if (!open) {
      if (!keepLocation) located.current = false
      return
    }
    if (!rowId || located.current) return
    const frame = requestAnimationFrame(() => {
      located.current = scrollToCurrentRow(root.current, rowId)
    })
    return () => cancelAnimationFrame(frame)
  }, [root, open, rowId, keepLocation])

  return (target = rowId) => {
    if (!target) return
    cancelAnimationFrame(manualFrame.current)
    manualFrame.current = requestAnimationFrame(() => {
      const host = root.current
      if (!scrollToCurrentRow(host, target, true)) return
      located.current = true
      /*
        The pulse alone was easy to miss, and on a phone the row can already
        be in view so "nothing happened" looked like a broken button. Leave a
        short, visible status on the list and mark the row for the full
        remembered time (not just the 850ms animation).
      */
      const row = host?.querySelector<HTMLElement>(`[data-current-row="${CSS.escape(target)}"]`)
      if (!row) return
      /*
        A short "已定位" status is created next to the list so the result is
        still clear when the row was already on screen. Skip it in minimal
        DOM stubs (tests) that have no document.
      */
      if (
        typeof document === 'undefined' ||
        typeof window.setTimeout !== 'function' ||
        typeof window.clearTimeout !== 'function' ||
        typeof host?.closest !== 'function' ||
        typeof row.setAttribute !== 'function'
      )
        return
      row.setAttribute('data-located', 'true')
      const hostParent = host.closest<HTMLElement>('.library-view, .large-main, .large-dialog') ?? host
      let status = hostParent?.querySelector<HTMLElement>('.locate-current-status')
      if (!status && hostParent) {
        status = document.createElement('p')
        status.className = 'locate-current-status'
        status.setAttribute('role', 'status')
        hostParent.appendChild(status)
      }
      if (!status) return
      status.textContent = '已定位到当前播放'
      window.clearTimeout(locateTimer.current)
      locateTimer.current = window.setTimeout(() => {
        status?.remove()
        row.removeAttribute('data-located')
      }, 2600)
    })
  }
}
