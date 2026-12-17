import assert from 'node:assert/strict'
import {test} from 'node:test'
import {componentHooks, loadComponent} from './helpers/component-fixture.mjs'

const hooks = componentHooks()
const {useMarqueeSelection} = await loadComponent('src/features/library/useMarqueeSelection.ts', {react: hooks.react})

function pointerTarget(matches) {
  return {
    closest: selector => (matches(selector) ? {} : null)
  }
}

test('multi-selection keeps title clicks out of the marquee without breaking desktop drag selection', () => {
  const originalWindow = globalThis.window
  const originalRect = globalThis.DOMRect
  const originalCss = globalThis.CSS
  const selected = []
  const windowListeners = new Map()
  const containerListeners = new Map()
  const row = {id: 'a', node: {getBoundingClientRect: () => ({left: 0, top: 0, right: 300, bottom: 60})}}
  const rowNode = row.node
  const element = {
    scrollLeft: 0,
    scrollTop: 0,
    getBoundingClientRect: () => ({left: 0, top: 0, width: 300, height: 300}),
    querySelector: selector => (selector === '[data-track-id="a"]' ? rowNode : null),
    addEventListener(type, callback) {
      containerListeners.set(type, callback)
    },
    removeEventListener(type) {
      containerListeners.delete(type)
    }
  }
  globalThis.window = {
    addEventListener(type, callback) {
      windowListeners.set(type, callback)
    },
    removeEventListener(type) {
      windowListeners.delete(type)
    }
  }
  globalThis.DOMRect = class {
    constructor(left, top, width, height) {
      Object.assign(this, {left, top, width, height, right: left + width, bottom: top + height})
    }
  }
  globalThis.CSS = {escape: value => value}
  try {
    const base = {
      container: {current: element},
      items: [{id: 'a'}],
      rowAttribute: 'data-track-id',
      enabled: true,
      onSelect: (ids, additive) => selected.push({ids, additive})
    }
    let selectionMode = true
    let state
    const render = () => {
      state = hooks.render(() => useMarqueeSelection({...base, selectionMode}))
    }
    render()
    hooks.commit()
    const press = target =>
      containerListeners.get('pointerdown')({
        button: 0,
        target,
        clientX: 20,
        clientY: 20,
        shiftKey: false,
        metaKey: false,
        ctrlKey: false
      })
    // A title press belongs to the row checkbox: no drag is armed and releasing
    // cannot clear the accumulated selection.
    press(pointerTarget(selector => selector.includes('.library-copy')))
    windowListeners.get('pointerup')({clientX: 20, clientY: 20})
    assert.equal(selected.length, 0)
    assert.equal(state.rect, null)

    // Empty list space still starts the marquee while multi-selection is on.
    press(pointerTarget(() => false))
    windowListeners.get('pointermove')({clientX: 80, clientY: 80})
    assert.deepEqual(selected.at(-1), {ids: ['a'], additive: false})

    // The same title press outside selection mode keeps the desktop marquee.
    windowListeners.get('pointerup')({clientX: 80, clientY: 80})
    selectionMode = false
    render()
    press(pointerTarget(selector => selector.includes('.library-copy')))
    windowListeners.get('pointermove')({clientX: 90, clientY: 90})
    assert.equal(selected.at(-1).additive, false)
  } finally {
    hooks.unmount()
    if (originalWindow === undefined) delete globalThis.window
    else globalThis.window = originalWindow
    if (originalRect === undefined) delete globalThis.DOMRect
    else globalThis.DOMRect = originalRect
    if (originalCss === undefined) delete globalThis.CSS
    else globalThis.CSS = originalCss
  }
})
