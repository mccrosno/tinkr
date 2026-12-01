// Moving Tinkr's things (`ui.modify` and `overlay.grab`): the parts that don't need a
// page. Hiding a word and following it need a real browser.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import type { PluginManifest } from '../src/plugins/api'
import { createApi } from '../src/plugins/host'
import { isWord, offsetIn, wordAt } from '../src/ui/grab'
import { modificationText } from '../src/ui/inspect'
import { cssName, Modifications, offLimits, StyleLayers, toDeclarations, type Declarations, type InlineStyle } from '../src/ui/modify'
import { toLines, type Word } from '../src/ui/textRects'
import { FakeFs } from './fakeFs'

const SIDES = ['top', 'right', 'bottom', 'left']
/** What a browser would make of a property: `margin` is four, an unknown one none. */
const longhands = (name: string) => (name === 'margin' ? SIDES.map((s) => `margin-${s}`) : name.startsWith('--') || /^(translate|color|opacity|border-radius|font-family|margin-\w+)$/.test(name) ? [name] : [])

/** An element's `style`, as much of it as is used; counts writes. */
function fakeStyle(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial).map(([k, v]) => [k, { value: v, priority: '' }]))
  const style = {
    writes: 0,
    get length() {
      return values.size
    },
    getPropertyValue: (name: string) => values.get(name)?.value ?? '',
    getPropertyPriority: (name: string) => values.get(name)?.priority ?? '',
    setProperty(name: string, value: string, priority = '') {
      for (const long of longhands(name)) {
        style.writes++
        // As a browser does with var() in a shorthand: the parts read as empty.
        values.set(long, { value: long !== name && value.includes('var(') ? '' : value, priority })
      }
      reindex()
    },
    removeProperty(name: string) {
      for (const long of longhands(name)) if (values.delete(long)) style.writes++
      reindex()
    },
  } as unknown as InlineStyle & { writes: number }
  function reindex() {
    for (let i = 0; i < 20; i++) delete (style as unknown as Record<number, string>)[i]
    ;[...values.keys()].forEach((k, i) => ((style as unknown as Record<number, string>)[i] = k))
  }
  reindex()
  return style
}

const declare = (styles: Record<string, unknown>) => toDeclarations(styles, () => fakeStyle())
const nothing: Declarations = new Map()
const values = (style: InlineStyle) => Object.fromEntries(Array.from({ length: style.length }, (_, i) => [style[i], style.getPropertyValue(style[i])]))

describe('what a plugin asks for', () => {
  test('shorthands become their parts, camel case and !important work, empty values are skipped', () => {
    expect(cssName('borderRadius')).toBe('border-radius')
    expect(cssName('--myColor')).toBe('--myColor')
    const got = declare({ margin: '4px !important', borderRadius: 8 + 'px', color: '', '--x': 'a' })
    expect([...got.keys()]).toEqual(['margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'border-radius', '--x'])
    expect(got.get('margin-left')).toEqual({ value: '4px', priority: 'important' })
    expect(got.get('border-radius')).toEqual({ value: '8px', priority: '' })
  })

  test('mistakes are said out loud', () => {
    expect(() => declare({ colour: 'red' })).toThrow("isn't CSS this window understands")
    expect(() => declare({ margin: 'var(--gap)' })).toThrow("can't take var()")
    expect(() => declare({ opacity: null })).toThrow('should be a string')
    expect(() => toDeclarations('color: red', () => fakeStyle())).toThrow('styles is an object')
    expect([...declare({ color: 'var(--tk-accent)' }).values()]).toEqual([{ value: 'var(--tk-accent)', priority: '' }])
  })
})

describe('layers of styles', () => {
  const el = (initial: Record<string, string> = {}) => ({ style: fakeStyle(initial) })

  test('the element gets its own values back', () => {
    const layers = new StyleLayers<ReturnType<typeof el>>()
    const target = el({ color: 'blue' })
    const owner = { plugin: 'a', order: 0 }
    layers.set(target, owner, declare({ color: 'red', translate: '1px' }))
    expect(values(target.style)).toEqual({ color: 'red', translate: '1px' })
    layers.set(target, owner, declare({ translate: '2px' }))
    expect(values(target.style)).toEqual({ color: 'blue', translate: '2px' })
    layers.set(target, owner, nothing)
    expect(values(target.style)).toEqual({ color: 'blue' })
  })

  test('asking for the same thing again writes nothing', () => {
    const layers = new StyleLayers<ReturnType<typeof el>>()
    const target = el()
    const owner = { plugin: 'a', order: 0 }
    layers.set(target, owner, declare({ translate: '1px' }))
    const writes = target.style.writes
    layers.set(target, owner, declare({ translate: '1px' }))
    expect(target.style.writes).toBe(writes)
  })

  test('two plugins on one property: the later name wins, and either can leave first', () => {
    for (const first of ['a', 'b']) {
      const layers = new StyleLayers<ReturnType<typeof el>>()
      const target = el({ color: 'black' })
      const a = { plugin: 'a', order: 1 }
      const b = { plugin: 'b', order: 0 }
      layers.set(target, b, declare({ color: 'blue' }))
      layers.set(target, a, declare({ color: 'red' }))
      expect(target.style.getPropertyValue('color')).toBe('blue')
      layers.set(target, first === 'a' ? a : b, nothing)
      expect(target.style.getPropertyValue('color')).toBe(first === 'a' ? 'blue' : 'red')
      layers.set(target, first === 'a' ? b : a, nothing)
      expect(target.style.getPropertyValue('color')).toBe('black')
    }
  })

  test('a value Tinkr writes meanwhile is the one put back, with the plugin still on top', () => {
    const layers = new StyleLayers<ReturnType<typeof el>>()
    const target = el({ color: 'black' })
    const owner = { plugin: 'a', order: 0 }
    layers.set(target, owner, declare({ color: 'red' }))
    target.style.setProperty('color', 'green')
    layers.set(target, owner, declare({ color: 'red' }))
    expect(target.style.getPropertyValue('color')).toBe('red')
    layers.set(target, owner, nothing)
    expect(target.style.getPropertyValue('color')).toBe('green')
  })

  test('and one written just before the plugin leaves is kept', () => {
    const layers = new StyleLayers<ReturnType<typeof el>>()
    const target = el()
    const owner = { plugin: 'a', order: 0 }
    layers.set(target, owner, declare({ color: 'red' }))
    target.style.setProperty('color', 'green')
    layers.set(target, owner, nothing)
    expect(target.style.getPropertyValue('color')).toBe('green')
  })
})

describe('modifications', () => {
  interface Fake {
    name: string
    style: ReturnType<typeof fakeStyle>
    card?: boolean
    holds?: Fake[]
    closest(): unknown
    contains(other: Fake): boolean
  }
  const element = (name: string, extra: { card?: boolean; holds?: Fake[] } = {}): Fake => ({
    name,
    style: fakeStyle(),
    ...extra,
    closest() {
      return this.card ? this : null
    },
    contains(other) {
      return other === this || !!this.holds?.includes(other)
    },
  })
  let found: Fake[]
  let pending: Fake[]
  let made: Modifications<Fake>
  let warnings: string[]
  const warn = (m: string) => void warnings.push(m)
  beforeEach(() => {
    found = [element('one')]
    pending = []
    warnings = []
    made = new Modifications<Fake>({ find: () => found, pendingCards: () => pending, probe: () => fakeStyle() })
  })

  test('reaches elements that appear, lets go of those that leave, and undoes itself', () => {
    let removed = false
    const one = found[0]
    const change = made.add('a', 'chat.message', { translate: '1px' }, warn, () => (removed = true))
    expect(one.style.getPropertyValue('translate')).toBe('1px')
    const two = element('two')
    found = [two]
    made.sync()
    expect(one.style.getPropertyValue('translate')).toBe('')
    expect(two.style.getPropertyValue('translate')).toBe('1px')
    change.set({ opacity: '0.5' })
    expect(values(two.style)).toEqual({ opacity: '0.5' })
    expect(made.of('a')).toEqual([{ target: 'chat.message', styles: [['opacity', '0.5']], elements: 1, leftAlone: 0 }])
    change.dispose()
    expect(values(two.style)).toEqual({})
    expect(removed).toBe(true)
    expect(made.size).toBe(0)
    change.set({ opacity: '0' })
    expect(values(two.style)).toEqual({})
  })

  test('a card, and what holds a waiting one, are left alone', () => {
    const card = element('card', { card: true })
    const chat = element('chat', { holds: [card] })
    found = [card, chat]
    made.add('a', 'panel', { opacity: '0' }, warn)
    // Not waiting for an answer: what's around it may change, the card never does.
    expect(chat.style.getPropertyValue('opacity')).toBe('0')
    expect(card.style.getPropertyValue('opacity')).toBe('')
    pending = [card]
    made.sync()
    expect(chat.style.getPropertyValue('opacity')).toBe('')
    expect(made.of('a')[0]).toMatchObject({ elements: 0, leftAlone: 2 })
    pending = []
    made.sync()
    expect(chat.style.getPropertyValue('opacity')).toBe('0')
    expect(warnings).toHaveLength(1)
    expect(offLimits(chat, [card])).toBe(true)
  })

  test('a mistake adds nothing', () => {
    expect(() => made.add('a', 'chat.permission', { opacity: '0' }, warn)).toThrow("can't be moved or restyled")
    expect(() => made.add('a', { part: 'chat.permission' }, { opacity: '0' }, warn)).toThrow("can't be moved or restyled")
    expect(() => made.add('a', 'chat.sendbutton' as 'chat', { opacity: '0' }, warn)).toThrow('no part called')
    expect(() => made.add('a', 'chat', { colour: 'red' }, warn)).toThrow()
    expect(made.size).toBe(0)
  })

  test('the report names no custom property’s value and nothing in quotes', () => {
    made.add('a', { part: 'chat.message', role: 'user' }, { '--note': 'SECRET', fontFamily: '"SECRET", serif', translate: '1px' }, warn)
    const text = modificationText(made.of('a')[0])
    expect(text).toBe('chat.message, role user: on 1 element; --note; font-family: "…", serif; translate: 1px')
    found = []
    made.sync()
    expect(modificationText(made.of('a')[0])).toContain('on no element right now')
  })
})

describe('finding a grabbed word again', () => {
  const nodes = [{ data: 'Hello ' }, { data: 'big world' }, { data: ' again' }]

  test('it has to be that whole word, at that place', () => {
    expect(isWord('big world', 4, 'world')).toBe(true)
    expect(isWord('big worlds', 4, 'world')).toBe(false)
    expect(isWord('bigworld', 3, 'world')).toBe(false)
    const offset = offsetIn(nodes, nodes[1], 4)!
    expect(offset).toBe(10)
    expect(wordAt(nodes, offset, 'world')).toEqual({ node: nodes[1], start: 4 })
    // Redrawn with the same text in other elements: still found.
    expect(wordAt([{ data: 'Hello big ' }, { data: 'world' }], offset, 'world')).toEqual({ node: { data: 'world' }, start: 0 })
    expect(wordAt([{ data: 'Hello, big world' }], offset, 'world')).toBeNull()
    expect(wordAt([{ data: 'Hi' }], offset, 'world')).toBeNull()
    expect(offsetIn(nodes, { data: 'elsewhere' }, 0)).toBeNull()
  })

  test('a line stops where a word was taken out', () => {
    const block = {}
    const word = (text: string, x: number, afterGap = false): Word => ({ text, x, y: 0, width: 30, height: 20, block, spaced: true, afterGap })
    expect(toLines([word('a', 0), word('c', 80, true), word('d', 120)]).map((l) => [l.text, l.x, l.width])).toEqual([
      ['a', 0, 30],
      ['c d', 80, 70],
    ])
  })
})

test('ui.modify needs the permission, and does nothing once the plugin is unloaded', () => {
  setActivePinia(createPinia())
  const plugin = (permissions: PluginManifest['permissions']) =>
    createApi({ name: 'x', dir: null, builtIn: false, manifest: { name: 'x', permissions } }, new FakeFs({}))
  expect(() => plugin([]).api.ui.modify('chat', { opacity: '0' })).toThrow('api.ui needs "ui"')
  const handle = plugin(['ui'])
  handle.disposeAll()
  const late = handle.api.ui.modify('chat', { opacity: '0' })
  late.set({ opacity: '1' })
  late.dispose()
})
