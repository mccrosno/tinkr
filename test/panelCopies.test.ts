// Panels that can be opened more than once: the copies' ids, their own content and cleanup,
// remembering them, and going away with their panel.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import type { PanelContext, PanelDefinition } from '../src/plugins/api'
import { MAX_PANEL_COPIES, usePlugins } from '../src/stores/plugins'
import { useSettings } from '../src/stores/settings'

class FakeElement {
  className = ''
  dataset: Record<string, string> = {}
  textContent = ''
  remove() {}
}
const realDocument = (globalThis as { document?: unknown }).document
beforeAll(() => {
  ;(globalThis as { document?: unknown }).document = { createElement: () => new FakeElement() }
})
afterAll(() => {
  ;(globalThis as { document?: unknown }).document = realDocument
})
beforeEach(() => setActivePinia(createPinia()))

/** A panel that notes each mount and cleanup. */
function watched(extra: Partial<PanelDefinition> = {}) {
  const mounted: string[] = []
  const cleaned: string[] = []
  const def: PanelDefinition = {
    id: 'view',
    title: 'View',
    multiple: true,
    mount(_el: HTMLElement, ctx: PanelContext) {
      mounted.push(ctx.id)
      return () => void cleaned.push(ctx.id)
    },
    ...extra,
  }
  return { def, mounted, cleaned }
}

describe('opening copies', () => {
  test('each copy is its own panel with its own mount, numbered from 2', () => {
    const plugins = usePlugins()
    const { def, mounted } = watched()
    plugins.registerPanel('p', 'view', def)
    expect(plugins.openInstance('view')).toBe('view#2')
    expect(plugins.openInstance('view')).toBe('view#3')
    expect(mounted).toEqual(['view', 'view#2', 'view#3'])
    expect(plugins.panels.get('view#2')).toMatchObject({ title: 'View 2', base: 'view', multiple: true })
    expect(plugins.panels.get('view')?.base).toBeUndefined()
    expect(plugins.instancesOf('view')).toEqual(['view#2', 'view#3'])
    expect(plugins.panels.get('view#2')!.el).not.toBe(plugins.panels.get('view')!.el)
  })

  test('a panel that does not ask for copies has none, and there is a limit', () => {
    const plugins = usePlugins()
    plugins.registerPanel('p', 'single', { ...watched().def, id: 'single', multiple: false })
    expect(plugins.openInstance('single')).toBeNull()
    plugins.registerPanel('p', 'view', watched().def)
    for (let i = 1; i < MAX_PANEL_COPIES; i++) expect(plugins.openInstance('view')).not.toBeNull()
    expect(plugins.openInstance('view')).toBeNull()
  })

  test('a plugin panel allows copies by default, unless it says false; Tinkr own panels ask', () => {
    const plugins = usePlugins()
    const { def } = watched({ multiple: undefined })
    plugins.registerPanel('p', 'view', def, undefined, true)
    expect(plugins.openInstance('view')).toBe('view#2')
    plugins.registerPanel('p', 'off', { ...watched().def, id: 'off', multiple: false }, undefined, true)
    expect(plugins.openInstance('off')).toBeNull()
    plugins.registerPanel('core', 'own', { ...watched().def, id: 'own', multiple: undefined })
    expect(plugins.openInstance('own')).toBeNull()
  })

  test('a number freed by closing a copy is used again', () => {
    const plugins = usePlugins()
    plugins.registerPanel('p', 'view', watched().def)
    plugins.openInstance('view')
    plugins.openInstance('view')
    plugins.removeInstance('view#2')
    expect(plugins.openInstance('view')).toBe('view#2')
  })

  test('"#" is kept for copies, and the palette gets a command', () => {
    const plugins = usePlugins()
    expect(() => plugins.registerPanel('p', 'a#2', watched().def)).toThrow(/"#"/)
    plugins.registerPanel('p', 'view', watched().def)
    expect(plugins.commands.get('view.another')?.title).toBe('View: open another')
    ;(plugins.commands.get('view.another')!.run as () => void)()
    expect(plugins.instancesOf('view')).toEqual(['view#2'])
  })
})

describe('closing and remembering', () => {
  test('removing a copy runs its cleanup and forgets it; the first panel cannot be removed this way', () => {
    const plugins = usePlugins()
    const { def, cleaned } = watched()
    plugins.registerPanel('p', 'view', def)
    plugins.openInstance('view')
    plugins.removeInstance('view')
    expect(cleaned).toEqual([])
    plugins.removeInstance('view#2')
    expect(cleaned).toEqual(['view#2'])
    expect(plugins.panels.has('view#2')).toBe(false)
    expect(useSettings().appValue('panels.instances', null)).toBeNull()
  })

  test('copies that were open come back with their panel, and go away with it', () => {
    const plugins = usePlugins()
    const first = watched()
    const registered = plugins.registerPanel('p', 'view', first.def)
    plugins.openInstance('view')
    plugins.openInstance('view')
    expect(useSettings().appValue<string[]>('panels.instances', [])).toEqual(['view#2', 'view#3'])

    // The panel's plugin is reloaded: its copies are made again, in their places.
    registered.dispose()
    expect(plugins.panels.size).toBe(0)
    expect(first.cleaned.sort()).toEqual(['view', 'view#2', 'view#3'])
    const again = watched()
    plugins.registerPanel('p', 'view', again.def)
    expect(again.mounted.sort()).toEqual(['view', 'view#2', 'view#3'])
    expect(plugins.panels.get('view#3')?.title).toBe('View 3')
  })
})
