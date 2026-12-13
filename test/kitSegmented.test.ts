import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { normalizeOptions, segmented } from '../src/kit/components/segmented'
import { installDom } from './dom'
import { TRAP, checkContract, newKit } from './kitHarness'

let dom: ReturnType<typeof installDom>
beforeAll(() => void (dom = installDom()))
afterAll(() => dom.uninstall())

describe('tk-segmented', () => {
  test('meets the component contract', () => {
    checkContract(segmented)
  })
  test('options may be strings or objects, bad ones are dropped', () => {
    expect(normalizeOptions(['a', 2, { value: 'x', label: 'X' }, { nope: 1 }, null])).toEqual([
      { value: 'a', label: 'a' },
      { value: '2', label: '2' },
      { value: 'x', label: 'X', title: undefined, disabled: false },
    ])
    expect(normalizeOptions('nope')).toEqual([])
  })
  test('choosing fires change once, updates aria and ignores a second press', () => {
    const { kit } = newKit()
    kit.register('tk', true, segmented)
    const seen: string[] = []
    const h = kit.create('tk-segmented', { options: ['a', 'b', 'c'], value: 'a', onChange: (v: string) => seen.push(v) }, 'me')
    const [a, b] = [...h.el.querySelectorAll('button')]
    expect(a!.getAttribute('aria-checked')).toBe('true')
    b!.click()
    b!.click()
    expect(seen).toEqual(['b'])
    expect(b!.getAttribute('aria-checked')).toBe('true')
    expect(a!.getAttribute('aria-checked')).toBe('false')
    expect(b!.tabIndex).toBe(0)
    expect(a!.tabIndex).toBe(-1)
  })
  test('the value prop moves the selection without firing change', () => {
    const { kit } = newKit()
    kit.register('tk', true, segmented)
    const seen: string[] = []
    const h = kit.create('tk-segmented', { options: ['a', 'b'], value: 'a', onChange: (v: string) => seen.push(v) }, 'me')
    h.update({ value: 'b' })
    expect(h.el.querySelector('[aria-checked="true"]')!.textContent).toBe('b')
    expect(seen).toEqual([])
  })
  test('changing options rebuilds the buttons; the same options keep them', () => {
    const { kit } = newKit()
    kit.register('tk', true, segmented)
    const h = kit.create('tk-segmented', { options: ['a', 'b'], value: 'a' }, 'me')
    const first = h.el.querySelector('button')
    h.update({ options: ['a', 'b'] })
    expect(h.el.querySelector('button')).toBe(first)
    h.update({ options: ['a', 'b', 'c'] })
    expect(h.el.querySelectorAll('button').length).toBe(3)
  })
  test('disabled options and a disabled control cannot be chosen', () => {
    const { kit } = newKit()
    kit.register('tk', true, segmented)
    const seen: string[] = []
    const h = kit.create('tk-segmented', { options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B', disabled: true }], value: 'a', onChange: (v: string) => seen.push(v) }, 'me')
    h.el.querySelectorAll('button')[1]!.click()
    expect(seen).toEqual([])
    h.update({ disabled: true })
    h.el.querySelectorAll('button')[0]!.click()
    expect(seen).toEqual([])
  })
  test('labels and titles are text, never markup', () => {
    const { kit } = newKit()
    kit.register('tk', true, segmented)
    const h = kit.create('tk-segmented', { options: [{ value: TRAP, label: TRAP, title: TRAP }], label: TRAP }, 'me')
    expect(h.el.querySelector('img')).toBeNull()
    expect(h.el.querySelector('script')).toBeNull()
    expect(h.el.querySelector('button')!.textContent).toBe(TRAP)
  })
  describe('icons', () => {
    const LIST = 'M8 6h12M8 12h12M8 18h12'
    const GRID = 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'

    test('an icon with no label makes an icon-only option; no usable icon keeps the value as the label', () => {
      expect(normalizeOptions([{ value: 'a', icon: LIST }, { value: 'b', icon: LIST, label: 'B' }, { value: 'c', icon: 'https://x.test/a.svg' }, { value: 'd', icon: 1 }])).toEqual([
        { value: 'a', label: '', icon: LIST, title: undefined, disabled: false },
        { value: 'b', label: 'B', icon: LIST, title: undefined, disabled: false },
        { value: 'c', label: 'c', title: undefined, disabled: false },
        { value: 'd', label: 'd', title: undefined, disabled: false },
      ])
    })
    test('text-only options are drawn exactly as before: plain text in the button', () => {
      const { kit } = newKit()
      kit.register('tk', true, segmented)
      const h = kit.create('tk-segmented', { options: [{ value: 'a', label: 'Alpha' }, 'b'], value: 'a' }, 'me')
      for (const b of h.el.querySelectorAll('button')) {
        expect(b.children.length).toBe(0)
        expect(b.hasAttribute('data-icon')).toBe(false)
        expect(b.hasAttribute('aria-label')).toBe(false)
      }
      expect(h.el.querySelector('button')!.textContent).toBe('Alpha')
    })
    test('icon-only: the icon is drawn and title (else the value) is the tooltip and the aria-label', () => {
      const { kit } = newKit()
      kit.register('tk', true, segmented)
      const h = kit.create('tk-segmented', { options: [{ value: 'list', icon: LIST, title: 'List' }, { value: 'grid', icon: GRID }], value: 'list', label: 'View' }, 'me')
      const [list, grid] = [...h.el.querySelectorAll('button')]
      expect(list!.getAttribute('data-icon')).toBe('only')
      // The name is always in the button (CSS shows it only when the user asks for names).
      expect(list!.querySelector('.tk-seg-label')!.textContent).toBe('List')
      expect(list!.querySelector('svg')!.getAttribute('data-tk-part')).toBe('component.tk-segmented.icon')
      expect(list!.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true')
      expect(list!.querySelector('svg path')!.getAttribute('d')).toBe(LIST)
      expect(list!.title).toBe('List')
      expect(list!.getAttribute('aria-label')).toBe('List')
      expect(grid!.title).toBe('grid')
      expect(grid!.getAttribute('aria-label')).toBe('grid')
    })
    test('icon and label: both drawn, named by the label', () => {
      const { kit } = newKit()
      kit.register('tk', true, segmented)
      const h = kit.create('tk-segmented', { options: [{ value: 'a', icon: LIST, label: 'List' }], value: 'a' }, 'me')
      const b = h.el.querySelector('button')!
      expect(b.getAttribute('data-icon')).toBe('with')
      expect(b.querySelector('svg')).not.toBeNull()
      expect(b.querySelector('.tk-seg-label')!.textContent).toBe('List')
      expect(b.hasAttribute('aria-label')).toBe(false)
    })
    test('an icon that is not path data is never drawn', () => {
      const { kit } = newKit()
      kit.register('tk', true, segmented)
      const h = kit.create('tk-segmented', { options: [{ value: 'a', label: 'A', icon: TRAP }, { value: 'b', icon: '<svg onload=x>' }] }, 'me')
      expect(h.el.querySelector('svg')).toBeNull()
      expect(h.el.querySelector('img')).toBeNull()
      expect([...h.el.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['A', 'b'])
    })
    test('changing only an icon rebuilds the buttons; the same icons keep them', () => {
      const { kit } = newKit()
      kit.register('tk', true, segmented)
      const h = kit.create('tk-segmented', { options: [{ value: 'a', icon: LIST, title: 'A' }], value: 'a' }, 'me')
      const first = h.el.querySelector('button')
      h.update({ options: [{ value: 'a', icon: LIST, title: 'A' }] })
      expect(h.el.querySelector('button')).toBe(first)
      h.update({ options: [{ value: 'a', icon: GRID, title: 'A' }] })
      expect(h.el.querySelector('button')).not.toBe(first)
      expect(h.el.querySelector('svg path')!.getAttribute('d')).toBe(GRID)
    })
    test('an icon-only option still chooses, fires change once, and takes the arrow keys', () => {
      const { kit } = newKit()
      kit.register('tk', true, segmented)
      const seen: string[] = []
      const h = kit.create('tk-segmented', { options: [{ value: 'a', icon: LIST, title: 'A' }, { value: 'b', icon: GRID, title: 'B' }], value: 'a', onChange: (v: string) => seen.push(v) }, 'me')
      document.body.append(h.el)
      const [a, b] = [...h.el.querySelectorAll('button')]
      // A press on the drawing inside the button counts as a press on the button.
      b!.querySelector('svg')!.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
      b!.click()
      expect(seen).toEqual(['b'])
      expect(b!.getAttribute('aria-checked')).toBe('true')
      b!.focus()
      b!.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
      expect(seen).toEqual(['b', 'a'])
      expect(a!.getAttribute('aria-checked')).toBe('true')
      h.dispose()
    })
  })
  test('arrow keys move the choice and wrap', () => {
    const { kit } = newKit()
    kit.register('tk', true, segmented)
    const seen: string[] = []
    const h = kit.create('tk-segmented', { options: ['a', 'b', 'c'], value: 'c', onChange: (v: string) => seen.push(v) }, 'me')
    document.body.append(h.el)
    const c = h.el.querySelectorAll('button')[2] as HTMLElement
    c.focus()
    c.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    expect(seen).toEqual(['a'])
    h.el.querySelector('.tk-seg')!.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'End', bubbles: true }))
    expect(seen).toEqual(['a', 'c'])
    h.dispose()
  })
})
