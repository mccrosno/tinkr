// The Components panel: what it works out (grouping, filtering, snippets, the light and
// dark colors) and, in happy-dom, that it waits until shown, makes examples only near the
// view, redraws only what changed and leaves nothing behind. Layout, scrolling and the
// real IntersectionObserver need a real browser.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ComponentDefinition, ComponentInfo, Disposable, PluginInfo } from '../src/plugins/api'
import { hover } from '../src/kit/components/hover'
import { segmented } from '../src/kit/components/segmented'
import { dataJson, eventRows, exampleProps, matchesQuery, propSummary, snippet } from '../src/kit/describe'
import { declaredComponents } from '../src/kit/declared'
import { entrySignature, groupComponents, schemeCss, schemeSets } from '../src/kit/gallery/model'
import { Gallery, type GalleryDeps } from '../src/kit/gallery/view'
import type { Kit } from '../src/kit/runtime'
import { installDom, settle } from './dom'
import { TRAP, newKit } from './kitHarness'

const TOKENS = readFileSync(join(import.meta.dir, '..', 'src', 'styles', 'tokens.css'), 'utf8')

const info = (over: Partial<ComponentInfo>): ComponentInfo => ({
  id: 'tk-x',
  version: '1.0.0',
  provider: 'tk',
  status: 'ready',
  kind: 'element',
  docs: '',
  display: 'contents',
  props: {},
  events: [],
  parts: {},
  tokens: {},
  example: null,
  extends: null,
  ...over,
})

describe('describing a component', () => {
  test('the snippet is the example as JSON, functions left out', () => {
    expect(snippet(info({ id: 'tk-segmented', example: { value: 'a', options: ['a', 'b'], onChange: () => 1 } }))).toBe(
      `const segmented = api.components.create('tk-segmented', {"value":"a","options":["a","b"]})\nparent.append(segmented.el)`,
    )
    expect(snippet(info({ id: 'weather-wind-rose' }))).toContain(`const windRose = api.components.create('weather-wind-rose', {})`)
    expect(snippet(info({ id: 'tk-3d' }))).toContain('const c3d =')
    expect(snippet(info({ id: 'tk-hover', kind: 'behavior', example: { rows: [] } }))).toBe(`api.components.attach('tk-hover', element, {"rows":[]})`)
  })

  test('a long example is written over several lines, and one too long to paste says so', () => {
    const long = snippet(info({ example: { a: 'x'.repeat(40), b: 'y'.repeat(40) } }))
    expect(long).toContain('{\n  "a": ')
    expect(snippet(info({ example: { a: 'x'.repeat(5000) } }))).toContain('too long to show')
  })

  test('a required function, which an example cannot hold, is written as a stub', () => {
    const hover = info({ id: 'tk-hover', kind: 'behavior', props: { resolve: { type: 'function', required: true, description: '(target) => text */ alert(1) /*' }, delay: { type: 'number' } }, example: { delay: 120 } })
    expect(snippet(hover)).toBe(`api.components.attach('tk-hover', element, {\n  "delay": 120,\n  resolve: (...args) => { /* (target) => text * / alert(1) /* */ },\n})`)
    expect(snippet(info({ props: { suggest: { type: 'function', required: true } } }))).toBe(`const x = api.components.create('tk-x', {\n  suggest: (...args) => { /* a function */ },\n})\nparent.append(x.el)`)
    // Optional ones are left out.
    expect(snippet(info({ props: { onPick: { type: 'function' } } }))).toContain(`create('tk-x', {})`)
  })

  test('examples are copied as data; a loop gives nothing rather than throwing', () => {
    const example = { list: [1, 2], fn: () => 1 }
    const copy = exampleProps(example)
    expect(copy).toEqual({ list: [1, 2] })
    expect(copy.list).not.toBe(example.list)
    const loop: Record<string, unknown> = {}
    loop.self = loop
    expect(exampleProps(loop)).toEqual({})
    expect(dataJson(loop)).toBeNull()
    expect(exampleProps(['not', 'an', 'object'])).toEqual({})
  })

  test('props, events and the filter', () => {
    expect(propSummary('size', { type: 'enum', values: ['s', 'm'], default: 'm' })).toBe('size: s|m = "m"')
    expect(propSummary('options', { type: 'array', required: true })).toBe('options: array (required)')
    expect(propSummary('n', { type: 'number', min: 0, max: 10 })).toBe('n: number 0..10')
    expect(eventRows(['change', 'item-click'])).toEqual([
      { event: 'change', prop: 'onChange', dom: 'tk-change' },
      { event: 'item-click', prop: 'onItemClick', dom: 'tk-item-click' },
    ])
    const seg = info({ id: 'tk-segmented', docs: 'One choice from a few', props: { options: { type: 'array' } }, events: ['change'] })
    expect(matchesQuery(seg, '')).toBe(true)
    expect(matchesQuery(seg, 'CHOICE seg')).toBe(true)
    expect(matchesQuery(seg, 'options change')).toBe(true)
    expect(matchesQuery(seg, 'choice table')).toBe(false)
    expect(matchesQuery(info({ provider: 'weather' }), 'forecast', 'Weather forecast')).toBe(true)
  })
})

describe('what the panel shows', () => {
  const plugins = [
    { name: 'zeta', displayName: 'Zeta', state: 'active' },
    { name: 'alpha', displayName: 'Alpha tools', state: 'disabled' },
  ] as Pick<PluginInfo, 'name' | 'displayName' | 'state'>[]

  test("Tinkr's first, then plugins by name, with a note for one that's off", () => {
    const groups = groupComponents([info({ id: 'zeta-b', provider: 'zeta' }), info({ id: 'tk-b' }), info({ id: 'alpha-a', provider: 'alpha', status: 'off' }), info({ id: 'tk-a' })], plugins)
    expect(groups.map((g) => g.title)).toEqual(['Tinkr', 'Alpha tools (alpha)', 'Zeta'])
    expect(groups[0]!.items.map((i) => i.id)).toEqual(['tk-a', 'tk-b'])
    expect(groups[1]!.note).toContain('turned off')
    expect(groups[2]!.note).toBe('')
  })

  test('an entry is drawn again only when what it shows changes', () => {
    const a = info({ example: { v: 1 } })
    expect(entrySignature(a)).toBe(entrySignature(info({ example: { v: 1 } })))
    expect(entrySignature(a)).not.toBe(entrySignature(info({ example: { v: 2 } })))
    expect(entrySignature(a)).not.toBe(entrySignature(info({ example: { v: 1 }, status: 'broken', problem: 'x' })))
  })

  test("light and dark come from tokens.css: the light set's colors, and tokens made from them", () => {
    const { light, dark } = schemeSets(TOKENS)
    expect(light.size).toBe(dark.size)
    expect(light.get('--tk-bg')).toBe('#f6f5f2')
    expect(dark.get('--tk-bg')).toBe('#15161a')
    expect(light.get('--tk-send-bg')).toBe('var(--tk-accent)')
    // Shapes and sizes stay the theme's.
    expect(light.has('--tk-radius')).toBe(false)
    expect(light.has('--tk-control-height')).toBe(false)
    const css = schemeCss('.x', 'light', light)
    expect(css.startsWith('.x {\n  color-scheme: light;')).toBe(true)
    expect(css).toContain('  --tk-surface: #ffffff;')
  })

  test('no tokens.css text gives empty sets, not an error', () => {
    expect(schemeSets('')).toEqual({ light: new Map(), dark: new Map() })
  })
})

describe('contributes.components in plugin.json', () => {
  test('a list of the plugin\'s own ids is used as it is', () => {
    expect(declaredComponents({ name: 'weather', contributes: { components: ['weather-gauge', 'weather-gauge', 'weather-wind-rose'] } })).toEqual({ ids: ['weather-gauge', 'weather-wind-rose'], problem: null })
    expect(declaredComponents({ name: 'weather' })).toEqual({ ids: [], problem: null })
  })

  test('anything else is a problem to report, never a crash', () => {
    for (const components of ['weather-gauge', 3, { a: 1 }, null]) {
      const found = declaredComponents({ name: 'weather', contributes: { components } as never })
      expect(found.ids).toEqual([])
      expect(found.problem).toContain('should be a list')
    }
    const mixed = declaredComponents({ name: 'weather', contributes: { components: ['weather-gauge', 'tk-x', 'Weather-Big', 7, 'weather-'] } as never })
    expect(mixed.ids).toEqual(['weather-gauge'])
    expect(mixed.problem).toContain('"tk-x", "Weather-Big", 7, "weather-"')
    expect(declaredComponents({ name: 'weather', contributes: 'x' as never })).toEqual({ ids: [], problem: null })
  })
})

// ---- the panel in happy-dom ---------------------------------------------------------

/** Stands in for the window's IntersectionObserver: tests say what's near the view. */
class FakeIO {
  static all = new Set<FakeIO>()
  targets = new Set<Element>()
  constructor(public cb: (records: { target: Element; isIntersecting: boolean }[]) => void) {
    FakeIO.all.add(this)
  }
  observe(el: Element) {
    this.targets.add(el)
  }
  unobserve(el: Element) {
    this.targets.delete(el)
  }
  disconnect() {
    this.targets.clear()
    FakeIO.all.delete(this)
  }
  static show(el: Element, near = true) {
    for (const o of FakeIO.all) if (o.targets.has(el)) o.cb([{ target: el, isIntersecting: near }])
  }
}

const badge: ComponentDefinition = {
  name: 'badge',
  version: '1.2.0',
  docs: 'A small word.',
  props: { text: { type: 'string', default: 'hi', description: 'What it says' } },
  parts: { root: 'The badge' },
  tokens: { '--tk-badge-bg': 'Its background' },
  example: { text: 'New' },
  create(props, ctx) {
    const el = ctx.h('span', { text: String(props.text) })
    return { el, update: (next) => void (el.textContent = String(next.text)) }
  },
}

const glow: ComponentDefinition = {
  name: 'glow',
  version: '1.0.0',
  docs: 'Lights up what is hovered.',
  example: { color: 'accent' },
  props: { color: { type: 'string' } },
  attach(root) {
    root.setAttribute('data-glowing', '')
    return { dispose: () => root.removeAttribute('data-glowing') }
  },
}

function setup(extra: ComponentInfo[] = [], visible = true) {
  const { kit, logs } = newKit()
  kit.register('tk', true, segmented)
  kit.register('tk', true, badge)
  kit.register('tk', true, glow)
  const pluginListeners = new Set<() => void>()
  const styles: string[] = []
  const copied: string[] = []
  let shown = visible
  const visibility = new Set<(v: boolean) => void>()
  const deps: GalleryDeps = {
    components: componentsOf(kit, extra),
    plugins: {
      list: () => [{ name: 'weather', displayName: 'Weather', state: 'disabled', builtIn: false }],
      onDidChange: (l) => (pluginListeners.add(l), { dispose: () => void pluginListeners.delete(l) }),
    },
    addStyle(css) {
      styles.push(css)
      return { dispose: () => void styles.splice(styles.indexOf(css), 1) }
    },
    tokensCss: TOKENS,
    IntersectionObserver: FakeIO as unknown as typeof IntersectionObserver,
    copy: async (text) => void copied.push(text),
  }
  const ctx = {
    get visible() {
      return shown
    },
    onDidChangeVisibility(l: (v: boolean) => void): Disposable {
      visibility.add(l)
      return { dispose: () => void visibility.delete(l) }
    },
  }
  const gallery = new Gallery(deps, ctx)
  document.body.append(gallery.root)
  const setVisible = (v: boolean) => {
    shown = v
    for (const l of [...visibility]) l(v)
  }
  const entry = (id: string) => gallery.root.querySelector<HTMLElement>(`[data-tk-gal-id="${id}"]`)!
  const stage = (id: string) => entry(id).querySelector<HTMLElement>('.tk-gal-stage')!
  return { kit, logs, gallery, styles, copied, setVisible, entry, stage, pluginListeners, visibility }
}

function componentsOf(kit: Kit, extra: ComponentInfo[]): GalleryDeps['components'] {
  return {
    create: (id, props, options) => kit.create(id, props, 'components', options),
    attach: (id, root, props, options) => kit.attach(id, root, props, 'components', options),
    list: () => [...kit.registry.infos(), ...extra],
    onDidChange: (listener) => kit.registry.onDidChange(listener),
  }
}

describe('the Components panel', () => {
  let dom: ReturnType<typeof installDom>
  beforeAll(() => void (dom = installDom()))
  afterAll(() => dom.uninstall())

  test('does nothing until it is shown, then lists every component by provider', () => {
    const off = info({ id: 'weather-gauge', provider: 'weather', status: 'off', docs: 'Provided by plugin "weather", which is turned off.' })
    const t = setup([off], false)
    expect(t.gallery.root.querySelector('.tk-gal-entry')).toBeNull()
    expect(t.styles).toEqual([])
    // The two switches are tk-segmented, made through the library.
    expect(t.gallery.root.querySelectorAll('.tk-gal-bar .tk-seg').length).toBe(2)

    t.setVisible(true)
    expect(t.styles.length).toBe(1)
    expect(t.styles[0]).toContain(".tk-gal[data-tk-gal-scheme='light'] .tk-gal-stage")
    const titles = [...t.gallery.root.querySelectorAll('.tk-gal-group-title')].map((e) => e.textContent)
    expect(titles).toEqual(['Tinkr', 'Weather'])
    expect([...t.gallery.root.querySelectorAll('.tk-gal-entry')].map((e) => e.getAttribute('data-tk-gal-id'))).toEqual(['tk-badge', 'tk-glow', 'tk-segmented', 'weather-gauge'])
    expect(t.gallery.root.querySelector('.tk-gal-count')!.textContent).toBe('4 components')
    // Off: the reason, and no example or snippet.
    expect(t.entry('weather-gauge').querySelector('.tk-gal-stage')).toBeNull()
    expect(t.entry('weather-gauge').querySelector('.tk-gal-status')!.textContent).toBe('off')
    expect(t.entry('weather-gauge').textContent).toContain('turned off')
    t.gallery.dispose()
  })

  test('the reference: props table, events, parts, tokens and the snippet', () => {
    const t = setup()
    const badgeEntry = t.entry('tk-badge')
    expect(badgeEntry.querySelector('.tk-gal-meta')!.textContent).toBe('1.2.0 · element')
    const cells = [...badgeEntry.querySelectorAll('tbody td')].map((td) => td.textContent)
    expect(cells).toEqual(['text', 'string', '"hi"', '', 'What it says'])
    expect(badgeEntry.textContent).toContain('component.tk-badge: The badge')
    expect(badgeEntry.textContent).toContain('--tk-badge-bg: Its background')
    expect(t.entry('tk-segmented').textContent).toContain('onChange prop, and tk-change on the element')
    expect(badgeEntry.querySelector('pre code')!.textContent).toBe(`const badge = api.components.create('tk-badge', {"text":"New"})\nparent.append(badge.el)`)
    expect(t.entry('tk-glow').querySelector('.tk-gal-meta')!.textContent).toBe('1.0.0 · attach')
    t.gallery.dispose()
  })

  test('examples exist only near the view, and go when they scroll away', () => {
    const t = setup()
    const before = t.kit.bindings.size // the two switches
    expect(t.stage('tk-badge').textContent).toBe('The example appears here.')
    FakeIO.show(t.stage('tk-badge'))
    expect(t.stage('tk-badge').textContent).toBe('New')
    expect(t.kit.bindings.size).toBe(before + 1)
    FakeIO.show(t.stage('tk-badge'), false)
    expect(t.stage('tk-badge').textContent).toBe('The example appears here.')
    expect(t.kit.bindings.size).toBe(before)
    t.gallery.dispose()
  })

  test('a behaviour is attached to a demo box', () => {
    const t = setup()
    FakeIO.show(t.stage('tk-glow'))
    const demo = t.stage('tk-glow').querySelector('[data-tk-gal-demo]')!
    expect(demo.hasAttribute('data-glowing')).toBe(true)
    expect(demo.querySelectorAll('button').length).toBe(3)
    FakeIO.show(t.stage('tk-glow'), false)
    expect(t.stage('tk-glow').querySelector('[data-tk-gal-demo]')).toBeNull()
    t.gallery.dispose()
  })

  test("a behaviour whose required function can't be in its example gets a stand-in", () => {
    const t = setup()
    t.kit.register('tk', true, hover)
    t.gallery.refresh()
    FakeIO.show(t.stage('tk-hover'))
    expect(t.stage('tk-hover').querySelector('[data-tk-gal-demo]')).not.toBeNull()
    expect(t.stage('tk-hover').textContent).not.toContain("couldn't be made")
    expect(t.entry('tk-hover').querySelector('pre code')!.textContent).toContain('resolve: (...args) => {')
    t.gallery.dispose()
    expect(t.kit.bindings.size).toBe(0)
  })

  test("an example's events are shown under it", () => {
    const t = setup()
    FakeIO.show(t.stage('tk-segmented'))
    const buttons = t.stage('tk-segmented').querySelectorAll('button')
    ;(buttons[1] as HTMLButtonElement).click()
    // The second option of the component's own example, whatever that example is.
    expect(t.entry('tk-segmented').querySelector('.tk-gal-event')!.textContent).toBe(`tk-change "${(buttons[1] as HTMLButtonElement).dataset.value}"`)
    t.gallery.dispose()
  })

  test('a change to the library redraws only what changed, on the next frame', async () => {
    const t = setup()
    const badgeEl = t.entry('tk-badge')
    const segmentedEl = t.entry('tk-segmented')
    FakeIO.show(t.stage('tk-segmented'))
    const live = t.stage('tk-segmented').firstElementChild
    const gone = t.kit.register('tk', true, { ...badge, name: 'badge-two', docs: 'Another.' })
    await settle()
    expect(t.entry('tk-badge-two')).not.toBeNull()
    expect(t.entry('tk-badge')).toBe(badgeEl)
    expect(t.entry('tk-segmented')).toBe(segmentedEl)
    expect(t.stage('tk-segmented').firstElementChild).toBe(live)
    gone.dispose()
    await settle()
    expect(t.gallery.root.querySelector('[data-tk-gal-id="tk-badge-two"]')).toBeNull()
    t.gallery.dispose()
  })

  test('the filter hides what does not match, and says so when nothing does', async () => {
    const t = setup()
    const filter = t.gallery.root.querySelector<HTMLInputElement>('.tk-gal-filter')!
    filter.value = 'choice'
    filter.dispatchEvent(new Event('input'))
    await settle()
    expect(t.entry('tk-segmented').hidden).toBe(false)
    expect(t.entry('tk-badge').hidden).toBe(true)
    expect(t.gallery.root.querySelector('.tk-gal-count')!.textContent).toBe('1 of 3')
    filter.value = 'nothing like this'
    filter.dispatchEvent(new Event('input'))
    await settle()
    expect(t.gallery.root.querySelector<HTMLElement>('.tk-gal-empty')!.hidden).toBe(false)
    expect(t.gallery.root.querySelector<HTMLElement>('.tk-gal-group')!.hidden).toBe(true)
    t.gallery.dispose()
  })

  test('the width and color switches set the examples, and Copy copies the snippet', async () => {
    const t = setup()
    const [width, scheme] = [...t.gallery.root.querySelectorAll('.tk-gal-bar .tk-seg')]
    ;(width!.querySelectorAll('button')[0] as HTMLButtonElement).click()
    expect(t.gallery.root.querySelector<HTMLElement>('.tk-gal-list')!.style.getPropertyValue('--tk-gal-width')).toBe('200px')
    ;(width!.querySelectorAll('button')[3] as HTMLButtonElement).click()
    expect(t.gallery.root.querySelector<HTMLElement>('.tk-gal-list')!.style.getPropertyValue('--tk-gal-width')).toBe('')
    ;(scheme!.querySelectorAll('button')[1] as HTMLButtonElement).click()
    expect(t.gallery.root.getAttribute('data-tk-gal-scheme')).toBe('light')
    t.entry('tk-badge').querySelector<HTMLButtonElement>('[data-tk-gal-copy]')!.click()
    await settle()
    expect(t.copied).toEqual([snippet({ id: 'tk-badge', kind: 'element', example: { text: 'New' } })])
    expect(t.entry('tk-badge').querySelector('[data-tk-gal-copy]')!.textContent).toBe('Copied')
    t.gallery.dispose()
  })

  test('text from a component is text, never markup', () => {
    const t = setup([info({ id: 'evil-x', provider: 'evil', docs: TRAP, props: { [`p`]: { type: 'string', description: TRAP, default: TRAP } }, parts: { root: TRAP }, tokens: { '--evil': TRAP }, example: { a: TRAP } })])
    expect(t.gallery.root.querySelector('img')).toBeNull()
    expect(t.gallery.root.querySelector('script')).toBeNull()
    expect(t.entry('evil-x').querySelector('.tk-gal-docs')!.textContent).toBe(TRAP)
    expect((globalThis as { __trap?: number }).__trap).toBeUndefined()
    t.gallery.dispose()
  })

  test('hiding the panel disposes the examples and the observer; showing it again brings them back', async () => {
    const t = setup()
    const before = t.kit.bindings.size
    FakeIO.show(t.stage('tk-badge'))
    expect(t.kit.bindings.size).toBe(before + 1)
    t.setVisible(false)
    expect(t.kit.bindings.size).toBe(before)
    expect(FakeIO.all.size).toBe(0)
    // Changes while hidden wait for the panel to come back.
    const extra = t.kit.register('tk', true, { ...badge, name: 'later' })
    await settle()
    expect(t.gallery.root.querySelector('[data-tk-gal-id="tk-later"]')).toBeNull()
    t.setVisible(true)
    expect(t.entry('tk-later')).not.toBeNull()
    expect(FakeIO.all.size).toBe(1)
    FakeIO.show(t.stage('tk-badge'))
    expect(t.stage('tk-badge').textContent).toBe('New')
    extra.dispose()
    t.gallery.dispose()
  })

  test('disposing leaves nothing behind', async () => {
    const t = setup()
    FakeIO.show(t.stage('tk-badge'))
    FakeIO.show(t.stage('tk-segmented'))
    t.gallery.dispose()
    t.gallery.dispose()
    expect(t.kit.bindings.size).toBe(0)
    expect(FakeIO.all.size).toBe(0)
    expect(t.styles).toEqual([])
    expect(t.pluginListeners.size).toBe(0)
    expect(t.visibility.size).toBe(0)
    expect(t.gallery.root.isConnected).toBe(false)
    // A late registry change does nothing.
    t.kit.register('tk', true, { ...badge, name: 'after' })
    await settle()
    expect(t.logs.filter((l) => l.includes(':error:'))).toEqual([])
  })
})
