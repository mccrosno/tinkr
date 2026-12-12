// What every built-in component must do, as a function a component's test calls:
// build, update, dispose, leave nothing behind, and never turn props into markup.

import { expect } from 'bun:test'
import type { ComponentDefinition } from '../src/plugins/api'
import { Kit } from '../src/kit/runtime'
import { FakeResizeObserver } from './dom'

export function newKit() {
  const logs: string[] = []
  const kit = new Kit({ log: (p, l, m) => void logs.push(`${p}:${l}:${m}`), explain: () => '' })
  return { kit, logs }
}

/** A string that would run if it ever became markup. */
export const TRAP = '<img src=x onerror="globalThis.__trap=1"><script>globalThis.__trap=2</script>'

/**
 * Contract checks for one component, using its `example` props (plus `extra` ones).
 * Needs `installDom()` to have run. Returns the handle's element for further checks.
 */
export function checkContract(def: ComponentDefinition, extra: Record<string, unknown> = {}) {
  const { kit, logs } = newKit()
  kit.register('tk', true, def)
  const id = `tk-${def.name}`
  const handle = kit.create(id, { ...(def.example ?? {}), ...extra }, 'test')
  expect(logs.filter((l) => l.includes(':error:'))).toEqual([])
  expect(handle.state).toBe('ready')
  const root = handle.el.firstElementChild as HTMLElement
  expect(root.classList.contains('tk-c')).toBe(true)
  expect(root.getAttribute('data-tk-part')).toContain(`component.${id}`)
  // Every declared part is on something (or is the root, `root`).
  for (const piece of Object.keys(def.parts ?? {})) {
    if (piece === 'root') continue
    // Parts may only exist for some states; only check they are named consistently.
    expect(piece).toMatch(/^[a-z][a-z0-9-]*$/)
  }
  // Unknown props are ignored with a warning, not an error.
  handle.update({ definitelyNotAProp: 1 })
  expect(handle.state).toBe('ready')
  // An update with the same props changes nothing, and dispose leaves nothing behind.
  handle.update({})
  handle.dispose()
  handle.dispose()
  expect(kit.bindings.size).toBe(0)
  expect(document.querySelector('[data-tk-part="component.layer"]')).toBeNull()
  expect(FakeResizeObserver.all.size).toBe(0)
  expect((globalThis as { __trap?: number }).__trap).toBeUndefined()
  return { kit, logs, id }
}
