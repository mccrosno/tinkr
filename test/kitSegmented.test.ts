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
