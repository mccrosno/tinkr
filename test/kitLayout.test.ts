import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { card, pressesCard } from '../src/kit/components/card'
import { LAYOUT_COMPONENTS } from '../src/kit/components/layout'
import { countText, section } from '../src/kit/components/section'
import { DEFAULT_BREAKPOINTS, normalizeBreakpoints, panelShell, widthClass } from '../src/kit/components/shell'
import { nextTabIndex, normalizeTabs, tabs } from '../src/kit/components/tabs'
import { FakeResizeObserver, installDom, settle } from './dom'
import { TRAP, checkContract, newKit } from './kitHarness'

let dom: ReturnType<typeof installDom>
beforeAll(() => void (dom = installDom()))
afterAll(() => dom.uninstall())

const key = (el: Element, k: string) => el.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
const rootOf = (handle: { el: HTMLElement }) => handle.el.firstElementChild as HTMLElement

describe('the layout group', () => {
  test('lists its four components, with ids that are free', () => {
    expect(LAYOUT_COMPONENTS.map((d) => d.name)).toEqual(['tabs', 'section', 'card', 'panel-shell'])
  })
  test('uses none of the dock\'s class names (.tk-tabs, .tk-tab, .tk-card…)', () => {
    for (const def of LAYOUT_COMPONENTS) {
      expect(def.css ?? '').not.toMatch(/\.tk-(tabs|tab|card)(?![a-z-])/)
      expect(def.css ?? '').not.toMatch(/\.tk-card-(body|header)/)
    }
  })
})

describe('tk-tabs', () => {
  const three = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B', badge: 2 }, { id: 'c', label: 'C' }]

  test('meets the component contract', () => {
    checkContract(tabs)
    checkContract(tabs, { overflow: 'wrap', size: 's', manual: true, controls: 'view' })
  })
  test('tabs may be strings or objects; bad entries and repeated ids are dropped', () => {
    expect(normalizeTabs(['x', 3, { id: 'y', label: 'Y', badge: 0, title: 'tip', disabled: true }, { id: 'x' }, { label: 'no id' }, { id: '' }, null, { id: 'z', badge: '' }])).toEqual([
      { id: 'x', label: 'x', disabled: false },
      { id: '3', label: '3', disabled: false },
      { id: 'y', label: 'Y', badge: '0', title: 'tip', disabled: true },
      { id: 'z', label: 'z', badge: undefined, title: undefined, disabled: false },
    ])
    expect(normalizeTabs('nope')).toEqual([])
  })
  test('the key model skips disabled tabs and wraps at the ends', () => {
    const list = [{ disabled: false }, { disabled: true }, { disabled: false }, { disabled: false }]
    expect(nextTabIndex(list, 0, 'ArrowRight')).toBe(2)
    expect(nextTabIndex(list, 3, 'ArrowRight')).toBe(0)
    expect(nextTabIndex(list, 0, 'ArrowLeft')).toBe(3)
    expect(nextTabIndex(list, 2, 'Home')).toBe(0)
    expect(nextTabIndex(list, 0, 'End')).toBe(3)
    expect(nextTabIndex(list, 0, 'ArrowDown')).toBeNull()
    expect(nextTabIndex([{ disabled: true }], 0, 'ArrowRight')).toBeNull()
  })
  test('is a tablist of tab buttons with one tab stop on the selected tab', () => {
    const { kit } = newKit()
    kit.register('tk', true, tabs)
    const h = kit.create('tk-tabs', { tabs: three, value: 'b', label: 'View' }, 'me')
    const root = rootOf(h)
    expect(root.getAttribute('role')).toBe('tablist')
    expect(root.getAttribute('aria-label')).toBe('View')
    expect(root.getAttribute('data-overflow')).toBe('scroll')
    const buttons = [...root.querySelectorAll('button')]
    expect(buttons.map((b) => b.getAttribute('role'))).toEqual(['tab', 'tab', 'tab'])
    expect(buttons.map((b) => b.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false'])
    expect(buttons.map((b) => b.tabIndex)).toEqual([-1, 0, -1])
    expect(buttons[1]!.querySelector('.tk-tabstrip-badge')!.textContent).toBe('2')
    expect(buttons[0]!.querySelector('.tk-tabstrip-badge')).toBeNull()
    h.dispose()
  })
  test('a click selects and fires change once; the value prop moves it without firing', () => {
    const { kit } = newKit()
    kit.register('tk', true, tabs)
    const seen: string[] = []
    const h = kit.create('tk-tabs', { tabs: three, value: 'a', onChange: (v: string) => seen.push(v) }, 'me')
    const [a, b, c] = [...rootOf(h).querySelectorAll('button')]
    b!.click()
    b!.click()
    expect(seen).toEqual(['b'])
    expect(b!.getAttribute('aria-selected')).toBe('true')
    expect(a!.tabIndex).toBe(-1)
    h.update({ value: 'c' })
    expect(c!.getAttribute('aria-selected')).toBe('true')
    expect(seen).toEqual(['b'])
    h.dispose()
  })
  test('an update that leaves value alone keeps the user\'s choice', () => {
    const { kit } = newKit()
    kit.register('tk', true, tabs)
    const h = kit.create('tk-tabs', { tabs: three, value: 'a' }, 'me')
    rootOf(h).querySelectorAll('button')[2]!.click()
    h.update({ tabs: three.map((t) => ({ ...t, badge: 9 })) })
    expect(rootOf(h).querySelector('[aria-selected="true"]')!.getAttribute('data-id')).toBe('c')
    h.dispose()
  })
  test('new badges and labels change text in place; tabs are kept by id', () => {
    const { kit } = newKit()
    kit.register('tk', true, tabs)
    const h = kit.create('tk-tabs', { tabs: three, value: 'a' }, 'me')
    const root = rootOf(h)
    const [a, b, c] = [...root.querySelectorAll('button')]
    const label = b!.querySelector('.tk-tabstrip-label')
    h.update({ tabs: [{ id: 'a', label: 'A' }, { id: 'b', label: 'Bee', badge: 5 }, { id: 'c', label: 'C', badge: 'new' }] })
    const now = [...root.querySelectorAll('button')]
    expect(now).toEqual([a!, b!, c!])
    expect(b!.querySelector('.tk-tabstrip-label')).toBe(label)
    expect(label!.textContent).toBe('Bee')
    expect(b!.querySelector('.tk-tabstrip-badge')!.textContent).toBe('5')
    expect(c!.querySelector('.tk-tabstrip-badge')!.textContent).toBe('new')
    // Reordered and one removed: the same buttons, in the new order.
    h.update({ tabs: [{ id: 'c', label: 'C' }, { id: 'a', label: 'A' }] })
    expect([...root.querySelectorAll('button')]).toEqual([c!, a!])
    expect(c!.querySelector('.tk-tabstrip-badge')).toBeNull()
    h.dispose()
  })
  describe('icons', () => {
    const PEN = 'M4 20h4L19 9l-4-4L4 16z'
    const CLOCK = 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 7v5l3 2'

    test('an icon with no label makes an icon-only tab; no usable icon keeps the id as the label', () => {
      expect(normalizeTabs([{ id: 'a', icon: PEN }, { id: 'b', icon: PEN, label: 'B' }, { id: 'c', icon: PEN, label: '' }, { id: 'd', icon: 'https://x.test/a.svg' }, { id: 'e', icon: 3 }])).toEqual([
        { id: 'a', label: '', icon: PEN, badge: undefined, title: undefined, disabled: false },
        { id: 'b', label: 'B', icon: PEN, badge: undefined, title: undefined, disabled: false },
        { id: 'c', label: '', icon: PEN, badge: undefined, title: undefined, disabled: false },
        { id: 'd', label: 'd', badge: undefined, title: undefined, disabled: false },
        { id: 'e', label: 'e', badge: undefined, title: undefined, disabled: false },
      ])
    })
    test('text-only tabs are drawn exactly as before: no icon, no data-icon, no aria-label', () => {
      const { kit } = newKit()
      kit.register('tk', true, tabs)
      const h = kit.create('tk-tabs', { tabs: three, value: 'a' }, 'me')
      for (const b of rootOf(h).querySelectorAll('button')) {
        expect(b.querySelector('svg')).toBeNull()
        expect(b.hasAttribute('data-icon')).toBe(false)
        expect(b.hasAttribute('aria-label')).toBe(false)
        expect(b.querySelector('.tk-tabstrip-label')!.hasAttribute('hidden')).toBe(false)
        expect(b.title).toBe(b.textContent!.replace(/\d+$/, ''))
      }
      h.dispose()
    })
    test('icon-only: the icon is drawn, the tooltip and aria-label come from title, else the id', () => {
      const { kit } = newKit()
      kit.register('tk', true, tabs)
      const h = kit.create('tk-tabs', { tabs: [{ id: 'hist', icon: CLOCK, title: 'History', badge: 3 }, { id: 'edit', icon: PEN }], value: 'hist' }, 'me')
      const [hist, edit] = [...rootOf(h).querySelectorAll('button')]
      expect(hist!.getAttribute('data-icon')).toBe('only')
      expect(hist!.querySelector('svg')!.getAttribute('data-tk-part')).toBe('component.tk-tabs.icon')
      expect(hist!.querySelector('svg path')!.getAttribute('d')).toBe(CLOCK)
      expect(hist!.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true')
      expect(hist!.querySelector('.tk-tabstrip-label')!.textContent).toBe('History')
      expect(hist!.title).toBe('History')
      expect(hist!.getAttribute('aria-label')).toBe('History, 3')
      expect(edit!.title).toBe('edit')
      expect(edit!.getAttribute('aria-label')).toBe('edit')
      h.dispose()
    })
    test('icon and label: both drawn, named by the label, the title still the tooltip', () => {
      const { kit } = newKit()
      kit.register('tk', true, tabs)
      const h = kit.create('tk-tabs', { tabs: [{ id: 'a', label: 'Alpha', icon: PEN }, { id: 'b', label: 'Beta', icon: PEN, title: 'The second' }], value: 'a' }, 'me')
      const [a, b] = [...rootOf(h).querySelectorAll('button')]
      expect(a!.getAttribute('data-icon')).toBe('with')
      expect(a!.firstElementChild!.tagName.toLowerCase()).toBe('svg')
      expect(a!.hasAttribute('aria-label')).toBe(false)
      expect(a!.title).toBe('Alpha')
      expect(b!.title).toBe('The second')
      h.dispose()
    })
    test('an icon that is not path data is never drawn', () => {
      const { kit } = newKit()
      kit.register('tk', true, tabs)
      const h = kit.create('tk-tabs', { tabs: [{ id: 'a', label: 'A', icon: TRAP }, { id: 'b', label: 'B', icon: '<svg onload=x>' }, { id: 'c', icon: 'url(http://x.test/a.svg)' }] }, 'me')
      expect(rootOf(h).querySelector('svg')).toBeNull()
      expect(rootOf(h).querySelector('img')).toBeNull()
      expect([...rootOf(h).querySelectorAll('.tk-tabstrip-label')].map((l) => l.textContent)).toEqual(['A', 'B', 'c'])
      h.dispose()
    })
    test('updates change the icon in place, and add or remove it, keeping the button', () => {
      const { kit } = newKit()
      kit.register('tk', true, tabs)
      const h = kit.create('tk-tabs', { tabs: [{ id: 'a', icon: PEN, title: 'Edit' }, { id: 'b', label: 'B' }], value: 'a' }, 'me')
      const [a, b] = [...rootOf(h).querySelectorAll('button')]
      const svg = a!.querySelector('svg')
      h.update({ tabs: [{ id: 'a', icon: CLOCK, title: 'Edit' }, { id: 'b', label: 'B' }] })
      expect(a!.querySelector('svg')).toBe(svg)
      expect(svg!.querySelector('path')!.getAttribute('d')).toBe(CLOCK)
      // Gains a label: icon and label. Then loses its icon: text only again, with no leftovers.
      h.update({ tabs: [{ id: 'a', icon: CLOCK, label: 'Edit' }, { id: 'b', label: 'B', icon: PEN }] })
      expect(a!.getAttribute('data-icon')).toBe('with')
      expect(a!.hasAttribute('aria-label')).toBe(false)
      expect(a!.querySelector('.tk-tabstrip-label')!.textContent).toBe('Edit')
      expect(a!.querySelector('.tk-tabstrip-label')!.hasAttribute('hidden')).toBe(false)
      expect(b!.getAttribute('data-icon')).toBe('with')
      h.update({ tabs: [{ id: 'a', label: 'Edit' }, { id: 'b', label: 'B' }] })
      for (const x of [a!, b!]) {
        expect(x.querySelector('svg')).toBeNull()
        expect(x.hasAttribute('data-icon')).toBe(false)
      }
      expect([...rootOf(h).querySelectorAll('button')]).toEqual([a!, b!])
      h.dispose()
    })
    test('an icon-only tab still selects, fires change and takes the arrow keys', () => {
      const { kit } = newKit()
      kit.register('tk', true, tabs)
      const seen: string[] = []
      const h = kit.create('tk-tabs', { tabs: [{ id: 'a', icon: PEN, title: 'A' }, { id: 'b', icon: CLOCK, title: 'B' }], value: 'a', onChange: (v: string) => seen.push(v) }, 'me')
      document.body.append(h.el)
      const [a, b] = [...rootOf(h).querySelectorAll('button')]
      b!.click()
      expect(seen).toEqual(['b'])
      expect(b!.getAttribute('aria-selected')).toBe('true')
      b!.focus()
      key(b!, 'ArrowLeft')
      expect(seen).toEqual(['b', 'a'])
      expect(a!.getAttribute('aria-selected')).toBe('true')
      h.dispose()
    })
  })
  test('disabled tabs cannot be chosen and arrow keys pass over them', () => {
    const { kit } = newKit()
    kit.register('tk', true, tabs)
    const seen: string[] = []
    const h = kit.create('tk-tabs', { tabs: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B', disabled: true }, { id: 'c', label: 'C' }], value: 'a', onChange: (v: string) => seen.push(v) }, 'me')
    document.body.append(h.el)
    const [a, b] = [...rootOf(h).querySelectorAll('button')]
    expect(b!.disabled).toBe(true)
    b!.click()
    expect(seen).toEqual([])
    a!.focus()
    key(a!, 'ArrowRight')
    expect(seen).toEqual(['c'])
    h.dispose()
  })
  test('arrow keys move focus and select, wrapping; Home and End go to the ends', () => {
    const { kit } = newKit()
    kit.register('tk', true, tabs)
    const seen: string[] = []
    const h = kit.create('tk-tabs', { tabs: three, value: 'c', onChange: (v: string) => seen.push(v) }, 'me')
    document.body.append(h.el)
    const [a, , c] = [...rootOf(h).querySelectorAll('button')]
    c!.focus()
    key(c!, 'ArrowRight')
    expect(seen).toEqual(['a'])
    expect(document.activeElement).toBe(a!)
    key(a!, 'End')
    expect(seen).toEqual(['a', 'c'])
    key(c!, 'Home')
    expect(seen).toEqual(['a', 'c', 'a'])
    expect(a!.tabIndex).toBe(0)
    h.dispose()
  })
  test('manual activation: arrows only move focus, Enter or Space selects', () => {
    const { kit } = newKit()
    kit.register('tk', true, tabs)
    const seen: string[] = []
    const h = kit.create('tk-tabs', { tabs: three, value: 'a', manual: true, onChange: (v: string) => seen.push(v) }, 'me')
    document.body.append(h.el)
    const [a, b, c] = [...rootOf(h).querySelectorAll('button')]
    a!.focus()
    key(a!, 'ArrowRight')
    expect(document.activeElement).toBe(b!)
    expect(seen).toEqual([])
    // The tab stop stays on the selected tab until something is chosen.
    expect(a!.tabIndex).toBe(0)
    key(b!, 'Enter')
    expect(seen).toEqual(['b'])
    key(b!, 'ArrowRight')
    key(c!, ' ')
    expect(seen).toEqual(['b', 'c'])
    h.dispose()
  })
  test('controls links each tab to its panel by id, and can be taken away', () => {
    const { kit } = newKit()
    kit.register('tk', true, tabs)
    const h = kit.create('tk-tabs', { tabs: three, value: 'a', controls: 'files' }, 'me')
    const a = rootOf(h).querySelector('button')!
    expect(a.id).toBe('files-tab-a')
    expect(a.getAttribute('aria-controls')).toBe('files-a')
    h.update({ controls: undefined })
    expect(a.hasAttribute('id')).toBe(false)
    expect(a.hasAttribute('aria-controls')).toBe(false)
    h.dispose()
  })
  test('the selected tab is scrolled into sight when the value changes, not on other updates', async () => {
    const { kit } = newKit()
    kit.register('tk', true, tabs)
    const h = kit.create('tk-tabs', { tabs: three, value: 'a' }, 'me')
    const calls: string[] = []
    for (const b of rootOf(h).querySelectorAll<HTMLElement>('button')) {
      b.scrollIntoView = ((options: ScrollIntoViewOptions) => void calls.push(`${b.dataset.id}:${options.inline}:${options.block}`)) as typeof b.scrollIntoView
    }
    h.update({ value: 'c' })
    h.update({ value: 'b' })
    await settle()
    expect(calls).toEqual(['b:nearest:nearest'])
    h.update({ tabs: three.map((t) => ({ ...t, badge: 1 })) })
    await settle()
    expect(calls.length).toBe(1)
    // A wrapping bar shows every tab: nothing to scroll.
    h.update({ overflow: 'wrap', value: 'a' })
    await settle()
    expect(calls.length).toBe(1)
    h.dispose()
  })
  test('a mouse wheel scrolls a one-row bar sideways', () => {
    const { kit } = newKit()
    kit.register('tk', true, tabs)
    const h = kit.create('tk-tabs', { tabs: three, value: 'a' }, 'me')
    const root = rootOf(h)
    const before = root.scrollLeft
    root.dispatchEvent(new window.WheelEvent('wheel', { deltaY: 40, bubbles: true }))
    expect(root.scrollLeft - before).toBe(40)
    h.dispose()
  })
  test('labels, badges, titles and ids are text, never markup', () => {
    const { kit } = newKit()
    kit.register('tk', true, tabs)
    const h = kit.create('tk-tabs', { tabs: [{ id: TRAP, label: TRAP, badge: TRAP, title: TRAP }], value: TRAP, label: TRAP, controls: TRAP }, 'me')
    const root = rootOf(h)
    expect(root.querySelector('img')).toBeNull()
    expect(root.querySelector('script')).toBeNull()
    expect(root.querySelector('.tk-tabstrip-label')!.textContent).toBe(TRAP)
    expect(root.querySelector('.tk-tabstrip-badge')!.textContent).toBe(TRAP)
    h.dispose()
  })
})

describe('tk-section', () => {
  test('meets the component contract', () => {
    checkContract(section)
    checkContract(section, { collapsible: false, density: 'compact', count: 'new' })
  })
  test('a count is a number or text', () => {
    expect(countText(3)).toBe('3')
    expect(countText(0)).toBe('0')
    expect(countText('12+')).toBe('12+')
    expect(countText('')).toBeNull()
    expect(countText(Number.NaN)).toBeNull()
    expect(countText({})).toBeNull()
  })
  test('gives body and actions slots that stay the same elements', () => {
    const { kit } = newKit()
    kit.register('tk', true, section)
    const h = kit.create('tk-section', { title: 'Runs' }, 'me')
    const body = h.slot('body')
    const actions = h.slot('actions')
    expect(body.classList.contains('tk-section-body')).toBe(true)
    expect(actions.classList.contains('tk-section-actions')).toBe(true)
    const mine = document.createElement('p')
    body.append(mine)
    h.update({ title: 'Builds', count: 2, subtitle: 'Today', collapsible: true })
    expect(h.slot('body')).toBe(body)
    expect(mine.parentElement).toBe(body)
    h.dispose()
  })
  test('collapsing hides the body without removing it, and fires toggle', () => {
    const { kit } = newKit()
    kit.register('tk', true, section)
    const seen: boolean[] = []
    const h = kit.create('tk-section', { title: 'Runs', collapsible: true, onToggle: (v: boolean) => seen.push(v) }, 'me')
    const root = rootOf(h)
    const body = h.slot('body')
    const mine = document.createElement('p')
    body.append(mine)
    const toggle = root.querySelector<HTMLButtonElement>('button.tk-section-toggle')!
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(toggle.getAttribute('aria-controls')).toBe(body.id)
    toggle.click()
    expect(seen).toEqual([false])
    expect(body.hidden).toBe(true)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(root.getAttribute('data-open')).toBe('false')
    expect(mine.parentElement).toBe(body)
    toggle.click()
    expect(seen).toEqual([false, true])
    expect(body.hidden).toBe(false)
    h.dispose()
  })
  test('the open prop opens and closes without firing toggle', () => {
    const { kit } = newKit()
    kit.register('tk', true, section)
    const seen: boolean[] = []
    const h = kit.create('tk-section', { title: 'Runs', collapsible: true, open: false, onToggle: (v: boolean) => seen.push(v) }, 'me')
    expect(h.slot('body').hidden).toBe(true)
    h.update({ open: true })
    expect(h.slot('body').hidden).toBe(false)
    expect(seen).toEqual([])
    h.dispose()
  })
  test('a section that cannot collapse has no button and always shows its body', () => {
    const { kit } = newKit()
    kit.register('tk', true, section)
    const h = kit.create('tk-section', { title: 'Runs', count: 4, open: false }, 'me')
    const root = rootOf(h)
    expect(root.querySelector('button')).toBeNull()
    expect(h.slot('body').hidden).toBe(false)
    const title = root.querySelector('.tk-section-title')!
    const heading = root.querySelector('[role="heading"]')!
    expect(heading.getAttribute('aria-level')).toBe('3')
    expect(root.getAttribute('aria-labelledby')).toBe(title.id)
    expect(heading.textContent).toBe('Runs4')
    // Becoming collapsible moves the same title into the button.
    h.update({ collapsible: true })
    expect(root.querySelector('button')!.contains(title)).toBe(true)
    expect(h.slot('body').hidden).toBe(true)
    h.update({ collapsible: false, level: 2 })
    expect(root.querySelector('button')).toBeNull()
    expect(heading.contains(title)).toBe(true)
    expect(heading.getAttribute('aria-level')).toBe('2')
    h.dispose()
  })
  test('with nothing to show in the head it is marked bare', () => {
    const { kit } = newKit()
    kit.register('tk', true, section)
    const h = kit.create('tk-section', {}, 'me')
    expect(rootOf(h).hasAttribute('data-bare')).toBe(true)
    h.update({ subtitle: 'x' })
    expect(rootOf(h).hasAttribute('data-bare')).toBe(false)
    h.dispose()
  })
  test('title, subtitle and count are text, never markup', () => {
    const { kit } = newKit()
    kit.register('tk', true, section)
    const h = kit.create('tk-section', { title: TRAP, subtitle: TRAP, count: TRAP, collapsible: true }, 'me')
    const root = rootOf(h)
    expect(root.querySelector('img')).toBeNull()
    expect(root.querySelector('script')).toBeNull()
    expect(root.querySelector('.tk-section-title')!.textContent).toBe(TRAP)
    expect(root.querySelector('.tk-section-subtitle')!.textContent).toBe(TRAP)
    h.dispose()
  })
})

describe('tk-card', () => {
  test('meets the component contract', () => {
    checkContract(card)
    checkContract(card, { tone: 'danger', padding: 'none', interactive: true })
  })
  test('gives body, actions and footer slots', () => {
    const { kit } = newKit()
    kit.register('tk', true, card)
    const h = kit.create('tk-card', { title: 'Build' }, 'me')
    const root = rootOf(h)
    expect(h.slot('body').classList.contains('tk-cardbox-body')).toBe(true)
    expect(h.slot('actions').classList.contains('tk-cardbox-actions')).toBe(true)
    expect(h.slot('footer').classList.contains('tk-cardbox-foot')).toBe(true)
    for (const name of ['body', 'actions', 'footer']) expect(root.contains(h.slot(name))).toBe(true)
    const body = h.slot('body')
    h.update({ title: 'Other', tone: 'warn' })
    expect(h.slot('body')).toBe(body)
    h.dispose()
  })
  test('tone and padding are attributes; a missing title or subtitle takes no room', () => {
    const { kit } = newKit()
    kit.register('tk', true, card)
    const h = kit.create('tk-card', { subtitle: 'only this' }, 'me')
    const root = rootOf(h)
    expect(root.getAttribute('data-tone')).toBe('default')
    expect(root.getAttribute('data-padding')).toBe('m')
    expect(root.querySelector<HTMLElement>('.tk-cardbox-title')!.hidden).toBe(true)
    expect(root.querySelector<HTMLElement>('.tk-cardbox-subtitle')!.hidden).toBe(false)
    expect(root.hasAttribute('data-untitled')).toBe(false)
    expect(root.hasAttribute('aria-labelledby')).toBe(false)
    h.update({ subtitle: undefined, tone: 'accent', padding: 's' })
    expect(root.hasAttribute('data-untitled')).toBe(true)
    expect(root.getAttribute('data-tone')).toBe('accent')
    expect(root.getAttribute('data-padding')).toBe('s')
    h.update({ title: 'Named' })
    expect(root.getAttribute('aria-labelledby')).toBe(root.querySelector('.tk-cardbox-title')!.id)
    h.dispose()
  })
  test('an interactive card takes focus, and Enter or Space clicks it', () => {
    const { kit } = newKit()
    kit.register('tk', true, card)
    let activated = 0
    const h = kit.create('tk-card', { title: 'Open', interactive: true, onActivate: () => activated++ }, 'me')
    document.body.append(h.el)
    const root = rootOf(h)
    expect(root.getAttribute('role')).toBe('button')
    expect(root.tabIndex).toBe(0)
    let clicks = 0
    h.el.addEventListener('click', () => clicks++)
    key(root, 'Enter')
    key(root, ' ')
    expect(clicks).toBe(2)
    expect(activated).toBe(2)
    h.dispose()
  })
  test('pressing a button inside an interactive card is not pressing the card', () => {
    const { kit } = newKit()
    kit.register('tk', true, card)
    let activated = 0
    const h = kit.create('tk-card', { title: 'Open', interactive: true, onActivate: () => activated++ }, 'me')
    const mine = document.createElement('button')
    h.slot('actions').append(mine)
    const text = document.createElement('span')
    h.slot('body').append(text)
    mine.click()
    key(mine, 'Enter')
    expect(activated).toBe(0)
    text.click()
    expect(activated).toBe(1)
    expect(pressesCard(rootOf(h), mine)).toBe(false)
    expect(pressesCard(rootOf(h), text)).toBe(true)
    expect(pressesCard(rootOf(h), document.body)).toBe(false)
    h.dispose()
  })
  test('a card that is not interactive is no button and fires nothing', () => {
    const { kit } = newKit()
    kit.register('tk', true, card)
    let activated = 0
    const h = kit.create('tk-card', { title: 'Plain', onActivate: () => activated++ }, 'me')
    const root = rootOf(h)
    expect(root.getAttribute('role')).toBe('group')
    expect(root.hasAttribute('tabindex')).toBe(false)
    root.click()
    key(root, 'Enter')
    expect(activated).toBe(0)
    h.update({ interactive: true })
    expect(root.tabIndex).toBe(0)
    h.update({ interactive: false })
    expect(root.hasAttribute('tabindex')).toBe(false)
    h.dispose()
  })
  test('title and subtitle are text, never markup', () => {
    const { kit } = newKit()
    kit.register('tk', true, card)
    const h = kit.create('tk-card', { title: TRAP, subtitle: TRAP }, 'me')
    const root = rootOf(h)
    expect(root.querySelector('img')).toBeNull()
    expect(root.querySelector('script')).toBeNull()
    expect(root.querySelector('.tk-cardbox-title')!.textContent).toBe(TRAP)
    h.dispose()
  })
})

describe('tk-panel-shell', () => {
  test('meets the component contract', () => {
    checkContract(panelShell)
    checkContract(panelShell, { padding: 'none', scroll: false, footer: false, breakpoints: [400] })
  })
  test('width classes follow the breakpoints', () => {
    expect(widthClass(200)).toBe('xs')
    expect(widthClass(320)).toBe('s')
    expect(widthClass(519)).toBe('s')
    expect(widthClass(600)).toBe('m')
    expect(widthClass(760)).toBe('l')
    expect(widthClass(5000)).toBe('l')
    expect(widthClass(450, [400])).toBe('s')
    expect(normalizeBreakpoints([700, 'x', 300, -1, 300, 500, 900])).toEqual([300, 500, 700])
    expect(normalizeBreakpoints([])).toEqual(DEFAULT_BREAKPOINTS)
    expect(normalizeBreakpoints('nope')).toEqual(DEFAULT_BREAKPOINTS)
  })
  test('gives top, body and footer slots in that order', () => {
    const { kit } = newKit()
    kit.register('tk', true, panelShell)
    const h = kit.create('tk-panel-shell', {}, 'me')
    const root = rootOf(h)
    expect([...root.children]).toEqual([h.slot('top'), h.slot('body'), h.slot('footer')])
    expect(root.getAttribute('data-scroll')).toBe('true')
    expect(root.getAttribute('data-padding')).toBe('s')
    expect(h.slot('footer').hidden).toBe(false)
    const mine = document.createElement('div')
    h.slot('body').append(mine)
    h.update({ footer: false, scroll: false, padding: 'm' })
    expect(h.slot('footer').hidden).toBe(true)
    expect(root.getAttribute('data-scroll')).toBe('false')
    expect(root.getAttribute('data-padding')).toBe('m')
    expect(mine.parentElement).toBe(h.slot('body'))
    h.dispose()
  })
  test('fires resize only when the width class changes', () => {
    const { kit } = newKit()
    kit.register('tk', true, panelShell)
    const seen: { width: number; height: number; size: string }[] = []
    const h = kit.create('tk-panel-shell', { onResize: (d: { width: number; height: number; size: string }) => seen.push(d) }, 'me')
    const root = rootOf(h)
    expect(root.hasAttribute('data-w')).toBe(false)
    FakeResizeObserver.resize(root, 300, 200)
    FakeResizeObserver.resize(root, 310, 220)
    FakeResizeObserver.resize(root, 319, 100)
    expect(seen).toEqual([{ width: 300, height: 200, size: 'xs' }])
    expect(root.getAttribute('data-w')).toBe('xs')
    FakeResizeObserver.resize(root, 600, 100)
    expect(seen.map((d) => d.size)).toEqual(['xs', 'm'])
    // A hidden panel measures 0 by 0: not a size to react to.
    FakeResizeObserver.resize(root, 0, 0)
    expect(seen.length).toBe(2)
    expect(root.getAttribute('data-w')).toBe('m')
    // New breakpoints re-sort the last size.
    h.update({ breakpoints: [700, 900] })
    expect(seen.map((d) => d.size)).toEqual(['xs', 'm', 'xs'])
    h.dispose()
    expect(FakeResizeObserver.all.size).toBe(0)
  })
  test('content put in a slot while the shell is missing moves in when it appears', () => {
    const { kit } = newKit()
    const h = kit.create('tk-panel-shell', {}, 'me')
    expect(h.state).toBe('missing')
    const mine = document.createElement('p')
    h.slot('body').append(mine)
    kit.register('tk', true, panelShell)
    expect(h.state).toBe('ready')
    expect(mine.parentElement).toBe(h.slot('body'))
    expect(h.slot('body').classList.contains('tk-shell-body')).toBe(true)
    h.dispose()
  })
})
