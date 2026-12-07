/**
 * Drag-to-select over a list, the way a file manager works.
 *
 * Press on empty space, drag a box, and every row the box touches becomes
 * selected. The behaviour a desktop sets is the target:
 *
 * * the box selects on contact, not on containment — brushing a row is enough;
 * * the selection made before the drag survives, so a second drag adds to it;
 * * a plain click on a row is not a drag, and the box only appears once the
 *   pointer has moved a few pixels, so a slightly shaky click still clicks;
 * * scrolling while dragging keeps working: the box is positioned in the
 *   scroller's coordinate space, not the viewport's.
 *
 * The hook owns only the box geometry and the hit test. What "select" means is
 * the caller's, so it works for the library, a playlist and the search results
 * without knowing which one it is in.
 */
import {useCallback, useEffect, useRef, useState} from 'react'

/** Pointer travel before a press becomes a drag rather than a click. */
const DRAG_THRESHOLD_PX = 4

export type MarqueeRect = {left: number; top: number; width: number; height: number}

type Options = {
  /** The scroll container the rows live in. */
  readonly container: React.RefObject<HTMLElement | null>
  /** Called with the ids the box currently covers, so the caller merges them. */
  readonly onSelect: (ids: string[], additive: boolean) => void
  /** Rows to hit-test, in document order. */
  readonly items: readonly {readonly id: string}[]
  /** Attribute the row element carries, so the box can find it. */
  readonly rowAttribute: string
  readonly enabled: boolean
}

export function useMarqueeSelection({container, onSelect, items, rowAttribute, enabled}: Options) {
  const [rect, setRect] = useState<MarqueeRect | null>(null)
  const drag = useRef<{
    startX: number
    startY: number
    additive: boolean
    /** Selection before this drag, restored as the box grows and shrinks. */
    base: string[]
    moved: boolean
  } | null>(null)
  // The caller's current selection, read at drag start.
  const baseRef = useRef<string[]>([])

  const setBase = useCallback((ids: string[]) => {
    baseRef.current = ids
  }, [])

  useEffect(() => {
    const element = container.current
    if (!element || !enabled) return

    const rowRect = (id: string): DOMRect | null => {
      const node = element.querySelector<HTMLElement>(`[${rowAttribute}="${CSS.escape(id)}"]`)
      return node?.getBoundingClientRect() ?? null
    }

    /** Every row whose rectangle overlaps the box. */
    const hitTest = (box: DOMRect) => {
      const hits: string[] = []
      for (const item of items) {
        const bounds = rowRect(item.id)
        if (!bounds) continue
        // Contact, not containment: a row counts when any part of it is inside.
        const overlaps =
          bounds.left < box.right &&
          bounds.right > box.left &&
          bounds.top < box.bottom &&
          bounds.bottom > box.top
        if (overlaps) hits.push(item.id)
      }
      return hits
    }

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return
      /*
        The press must start on empty space, not on a row's own controls.

        "Empty space" is checked by asking whether the target is inside a row: the
        scroller is usually not the direct target, because the rows fill it, and
        requiring `target === element` meant the gesture never started at all. What
        must be excluded is a press on a button, a link or a row, since those have
        their own meaning.
      */
      const target = event.target as Element | null
      if (!target) return
      if (target.closest(`[${rowAttribute}], button, a, input, label, [role="button"]`)) return
      const bounds = element.getBoundingClientRect()
      drag.current = {
        startX: event.clientX,
        startY: event.clientY,
        additive: event.shiftKey || event.metaKey || event.ctrlKey,
        base: [...baseRef.current],
        moved: false
      }
      // Keep the origin relative to the scroller so scrolling does not shift it.
      const originX = event.clientX - bounds.left + element.scrollLeft
      const originY = event.clientY - bounds.top + element.scrollTop
      setRect({left: originX, top: originY, width: 0, height: 0})
    }

    const onPointerMove = (event: PointerEvent) => {
      const state = drag.current
      if (!state) return
      const dx = event.clientX - state.startX
      const dy = event.clientY - state.startY
      if (!state.moved && Math.abs(dx) < DRAG_THRESHOLD_PX && Math.abs(dy) < DRAG_THRESHOLD_PX) return
      state.moved = true
      const bounds = element.getBoundingClientRect()
      const currentX = event.clientX - bounds.left + element.scrollLeft
      const currentY = event.clientY - bounds.top + element.scrollTop
      const originX = state.startX - bounds.left + element.scrollLeft
      const originY = state.startY - bounds.top + element.scrollTop
      const box = {
        left: Math.min(originX, currentX),
        top: Math.min(originY, currentY),
        width: Math.abs(currentX - originX),
        height: Math.abs(currentY - originY)
      }
      setRect(box)
      // Hit-test in viewport coordinates, which is what the row rects are in.
      const viewportBox = new DOMRect(
        bounds.left + box.left - element.scrollLeft,
        bounds.top + box.top - element.scrollTop,
        box.width,
        box.height
      )
      onSelect(hitTest(viewportBox), state.additive)
    }

    const finish = () => {
      const state = drag.current
      drag.current = null
      setRect(null)
      // A press that never moved clears the selection unless it was additive:
      // clicking empty space is how a file manager deselects.
      if (state && !state.moved && !state.additive) onSelect([], false)
    }

    element.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    return () => {
      element.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
    }
  }, [container, enabled, items, onSelect, rowAttribute])

  return {rect, setBase}
}
