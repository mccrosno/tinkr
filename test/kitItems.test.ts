import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createBinder, makeBundle, sameAttrs } from '../src/kit/model/bundle'
import { controlLabelsAt, itemView, normalizeItems, readItems, sameItems } from '../src/kit/model/items'
import { segmented } from '../src/kit/components/segmented'
import { tabs } from '../src/kit/components/tabs'
import { installDom } from './dom'
import { newKit } from './kitHarness'

let dom: ReturnType<typeof installDom>
beforeAll(() => void (dom = installDom()))
afterAll(() => dom.uninstall())

const LIST = 'M8 6h12M8 12h12M8 18h12'
const DOT = 'M12 12h.01'
const TONES = ['ok', 'warn']

describe('items: reading', () => {
  test('strings, numbers and objects; bad entries dropped; unknown tones dropped', () => {
    const items = readItems(['a', 2, { id: 'x', label: 'X', tone: 'warn' }, { id: 'y', tone: 'pink' }, { nope: 1 }, null], { idKey: 'id', tones: TONES })
    expect(items.map((i) => [i.id, i.label, i.tone, i.plain])).toEqual([
      ['a', 'a', undefined, true],
      ['2', '2', undefined, true],
      ['x', 'X', 'warn', false],
      ['y', 'y', undefined, false],
    ])
  })
  test('unique drops empty and repeated ids; badge reads text and numbers', () => {
    const items = readItems([{ id: '' }, { id: 'a', badge: 0 }, { id: 'a' }, { id: 'b', badge: '' }], { idKey: 'id', tones: [], unique: true, badge: true })
    expect(items.map((i) => [i.id, i.badge])).toEqual([['a', '0'], ['b', undefined]])
  })
  test('an icon with no label is icon-only; an unusable icon keeps the id as the label', () => {
    const [a, b] = readItems([{ value: 'a', icon: LIST, iconActive: DOT }, { value: 'b', icon: 'https://x.test/a.svg' }], { idKey: 'value', tones: [] })
    expect(a!.label).toBe('')
    expect(a!.icon).toBe(LIST)
    expect(a!.iconActive).toBe(DOT)
    expect(b!.label).toBe('b')
    expect(b!.icon).toBeUndefined()
  })
  test('sameItems compares what is drawn', () => {
    const read = (raw: unknown) => readItems(raw, { idKey: 'id', tones: TONES })
    expect(sameItems(read([{ id: 'a', icon: LIST }]), read([{ id: 'a', icon: LIST }]))).toBe(true)
    expect(sameItems(read([{ id: 'a', icon: LIST }]), read([{ id: 'a', icon: DOT }]))).toBe(false)
  })
})

describe('items: what one shows', () => {
  const [iconOnly, both, text] = readItems([{ id: 'grid', icon: LIST, iconActive: DOT, title: 'Grid' }, { id: 'b', label: 'Beta', icon: LIST }, 'c'], { idKey: 'id', tones: [] })

  test('names: the title, else the label, else (icon-only) the id', () => {
    expect(itemView(iconOnly!, { selected: false, labels: 'icons' }).name).toBe('Grid')
    expect(itemView(both!, { selected: false, labels: 'icons' }).name).toBe('Beta')
    const [bare] = readItems([{ id: 'x', icon: LIST }], { idKey: 'id', tones: [] })
    expect(itemView(bare!, { selected: false, labels: 'icons' }).name).toBe('x')
    // An icon-only item's words are its name, for when the user asks for names.
    expect(itemView(iconOnly!, { selected: false, labels: 'icons' }).label).toBe('Grid')
  })
  test('the active icon while selected; the base icon either way', () => {
    const idle = itemView(iconOnly!, { selected: false, labels: 'icons' })
    const on = itemView(iconOnly!, { selected: true, labels: 'icons' })
    expect(idle.icon!.d).toBe(LIST)
    expect(on.icon!.d).toBe(DOT)
    expect(on.baseIcon!.d).toBe(LIST)
  })
  test('"Controls show" decides showIcon and showLabel', () => {
    const show = (item: typeof both, labels: 'icons' | 'both' | 'text') => {
      const v = itemView(item!, { selected: false, labels })
      return [v.showIcon, v.showLabel]
    }
    expect(show(iconOnly, 'icons')).toEqual([true, false])
    expect(show(iconOnly, 'both')).toEqual([true, true])
    expect(show(iconOnly, 'text')).toEqual([false, true])
    expect(show(both, 'icons')).toEqual([true, true])
    expect(show(text, 'icons')).toEqual([false, true])
  })
  test('a disabled control disables every item; views are frozen', () => {
    const v = itemView(text!, { selected: false, labels: 'icons', disabled: true })
    expect(v.disabled).toBe(true)
    expect(Object.isFrozen(v)).toBe(true)
  })
  test('normalizeItems reads and views in one go', () => {
    const views = normalizeItems(['a', { id: 'b', icon: LIST }], { idKey: 'id', tones: [], selected: 'b', labels: 'both' })
    expect(views.map((v) => [v.key, v.selected, v.showLabel])).toEqual([['a', false, true], ['b', true, true]])
  })
  test('controlLabelsAt reads the nearest data-tk-controls, else icons', () => {
    const outer = document.createElement('div')
    const inner = document.createElement('span')
    outer.append(inner)
    expect(controlLabelsAt(inner)).toBe('icons')
    outer.setAttribute('data-tk-controls', 'text')
    expect(controlLabelsAt(inner)).toBe('text')
    outer.setAttribute('data-tk-controls', 'nonsense')
    expect(controlLabelsAt(inner)).toBe('icons')
  })
})

describe('bundles', () => {
  test('bind writes the key and attributes, leaves null ones off, and removes what went away', () => {
    const binder = createBinder()
    const el = document.createElement('button')
    binder.bind(el, makeBundle('k', { role: 'tab', title: 'T', 'aria-label': null }))
    expect(el.getAttribute('data-tk-key')).toBe('k')
    expect(el.getAttribute('role')).toBe('tab')
    expect(el.hasAttribute('aria-label')).toBe(false)
    binder.bind(el, makeBundle('k', { role: 'tab', 'aria-label': 'Named' }))
    expect(el.hasAttribute('title')).toBe(false)
    expect(el.getAttribute('aria-label')).toBe('Named')
  })
  test('a rebind writes only what changed, so attributes others added stay', () => {
    const binder = createBinder()
    const el = document.createElement('div')
    binder.bind(el, makeBundle('root', { 'data-tk-part': 'component.x.root', 'aria-disabled': 'false' }))
    // What the component runtime does to every root after create.
    el.setAttribute('data-tk-part', `component component.x ${el.getAttribute('data-tk-part')}`)
    binder.bind(el, makeBundle('root', { 'data-tk-part': 'component.x.root', 'aria-disabled': 'true' }))
    expect(el.getAttribute('data-tk-part')).toBe('component component.x component.x.root')
    expect(el.getAttribute('aria-disabled')).toBe('true')
  })
  test('delegated handlers run innermost first, always the current bundle\'s', () => {
    const binder = createBinder()
    const root = document.createElement('div')
    const button = document.createElement('button')
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    button.append(icon)
    root.append(button)
    const seen: string[] = []
    binder.bind(root, makeBundle('root', {}, { click: () => seen.push('root') }))
    binder.bind(button, makeBundle('b', {}, { click: () => seen.push('old') }))
    binder.bind(button, makeBundle('b', {}, { click: (_e, el) => seen.push(`new:${el.getAttribute('data-tk-key')}`) }))
    const controller = new AbortController()
    binder.listen(root, ['click'], controller.signal)
    icon.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    expect(seen).toEqual(['new:b', 'root'])
    expect(binder.keyOf(icon)).toBe('b')
    binder.drop('b')
    expect(binder.keyOf(icon)).toBe('root')
    controller.abort()
  })
  test('sameAttrs ignores handlers', () => {
    expect(sameAttrs(makeBundle('a', { x: '1' }, { click: () => {} }), makeBundle('a', { x: '1' }))).toBe(true)
    expect(sameAttrs(makeBundle('a', { x: '1' }), makeBundle('a', { x: '2' }))).toBe(false)
  })
})

describe('the default skins keep the runtime\'s parts on their root', () => {
  test('tk-segmented and tk-tabs after updates', () => {
    const { kit } = newKit()
    kit.register('tk', true, segmented)
    kit.register('tk', true, tabs)
    const s = kit.create('tk-segmented', { options: ['a', 'b'], value: 'a' }, 'me')
    const t = kit.create('tk-tabs', { tabs: ['a', 'b'], value: 'a' }, 'me')
    s.update({ options: ['a', 'b'], value: 'b', disabled: true })
    t.update({ tabs: ['a', 'b'], value: 'b', label: 'View' })
    expect(s.el.querySelector('.tk-seg')!.getAttribute('data-tk-part')).toContain('component.tk-segmented ')
    expect(t.el.querySelector('.tk-tabstrip')!.getAttribute('data-tk-part')).toContain('component.tk-tabs ')
    s.dispose()
    t.dispose()
  })
})
