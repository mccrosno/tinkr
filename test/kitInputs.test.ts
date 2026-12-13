// The input components in a small DOM (happy-dom): contract, keyboard, events, updates that
// don't rebuild, disabled states, text never markup, and the combobox's popup and listeners
// cleaned up. Layout (sizes, where the list lands) is checked through the pure functions in
// kitInputsLogic.test.ts; happy-dom has no real boxes.

import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { ComponentDefinition, ComponentHandle } from '../src/plugins/api'
import { chip } from '../src/kit/components/chip'
import { combobox } from '../src/kit/components/combobox'
import { INPUT_COMPONENTS } from '../src/kit/components/inputs'
import { numberStepper } from '../src/kit/components/stepper'
import { switchControl } from '../src/kit/components/switch'
import { tagInput } from '../src/kit/components/tagInput'
import { FakeResizeObserver, installDom, settle } from './dom'
import { TRAP, checkContract, newKit } from './kitHarness'

let dom: ReturnType<typeof installDom>
beforeAll(() => void (dom = installDom()))
afterAll(() => dom.uninstall())

/** Handles put in the page by a test, disposed after it. */
const live: ComponentHandle[] = []
afterEach(() => {
  for (const h of live.splice(0)) {
    h.dispose()
    h.el.remove()
  }
})

function kitWith(...defs: ComponentDefinition[]) {
  const made = newKit()
  for (const def of defs) made.kit.register('tk', true, def)
  return made
}

/** Make a component and put it in the page (for focus and the popup layer). */
function mount(kit: ReturnType<typeof newKit>['kit'], id: string, props: Record<string, unknown>) {
  const h = kit.create(id, props, 'me')
  document.body.append(h.el)
  live.push(h)
  return h
}

function key(el: Element, k: string, init: Record<string, unknown> = {}) {
  const e = new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })
  el.dispatchEvent(e)
  return e
}

function type(input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new window.Event('input', { bubbles: true }))
}

const layer = () => document.querySelector<HTMLElement>('[data-tk-part="component.layer"]')
const listbox = () => document.querySelector<HTMLElement>('[data-tk-part="component.layer"] [role="listbox"]')
const shownOptions = () => [...(listbox()?.querySelectorAll<HTMLElement>('.tk-combo-opt') ?? [])]
const noMarkup = () => {
  expect(document.querySelector('img')).toBeNull()
  expect(document.querySelector('script')).toBeNull()
  expect((globalThis as { __trap?: number }).__trap).toBeUndefined()
}

describe('the input group', () => {
  test('lists all five, the tag input after what it is made of', () => {
    const names = INPUT_COMPONENTS.map((d) => d.name)
    expect(names).toEqual(['switch', 'number-stepper', 'chip', 'combobox', 'tag-input'])
  })
  test('no class collides with Tinkr\'s global .tk-switch, .tk-chip or .tk-input', () => {
    for (const def of INPUT_COMPONENTS) {
      expect(def.css ?? '').not.toMatch(/\.tk-(switch|chip|input)(?![-\w])/)
    }
  })
})

describe('tk-switch', () => {
  test('meets the component contract', () => {
    checkContract(switchControl)
    checkContract(switchControl, { label: '', disabled: true })
  })
  test('is a button with role="switch", never a checkbox', () => {
    const { kit } = kitWith(switchControl)
    const h = kit.create('tk-switch', { label: 'Wrap' }, 'me')
    const track = h.el.querySelector<HTMLButtonElement>('[role="switch"]')!
    expect(track.tagName).toBe('BUTTON')
    expect(track.getAttribute('type')).toBe('button')
    expect(h.el.querySelector('input')).toBeNull()
    h.dispose()
  })
  test('a click on the switch or on its label toggles once and fires change', () => {
    const { kit } = kitWith(switchControl)
    const seen: boolean[] = []
    const h = mount(kit, 'tk-switch', { label: 'Wrap lines', onChange: (v: boolean) => seen.push(v) })
    const track = h.el.querySelector<HTMLButtonElement>('[role="switch"]')!
    expect(track.getAttribute('aria-checked')).toBe('false')
    track.click()
    expect(seen).toEqual([true])
    expect(track.getAttribute('aria-checked')).toBe('true')
    expect(h.el.querySelector('.tk-switch-root')!.getAttribute('data-tk-state')).toBe('on')
    h.el.querySelector<HTMLElement>('.tk-switch-label')!.click()
    expect(seen).toEqual([true, false])
    // The label click moved focus to the switch, as a <label> would.
    expect(document.activeElement).toBe(track)
  })
  test('the label names the switch; it can be hidden or put before it', () => {
    const { kit } = kitWith(switchControl)
    const h = kit.create('tk-switch', { label: 'Autosave' }, 'me')
    const root = h.el.querySelector('.tk-switch-root')!
    const track = root.querySelector('[role="switch"]')!
    const label = root.querySelector('.tk-switch-label')!
    expect(track.getAttribute('aria-labelledby')).toBe(label.id)
    expect(label.textContent).toBe('Autosave')
    expect(root.lastElementChild).toBe(label)
    h.update({ labelPosition: 'before' })
    expect(root.firstElementChild).toBe(label)
    h.update({ hideLabel: true })
    expect(root.hasAttribute('data-label-hidden')).toBe(true)
    expect(root.contains(label)).toBe(true)
    h.update({ label: '' })
    expect(track.hasAttribute('aria-labelledby')).toBe(false)
    expect(root.querySelector('.tk-switch-label')).toBeNull()
    h.dispose()
  })
  test('disabled ignores clicks on the switch and on the label', () => {
    const { kit } = kitWith(switchControl)
    const seen: boolean[] = []
    const h = kit.create('tk-switch', { label: 'L', disabled: true, onChange: (v: boolean) => seen.push(v) }, 'me')
    h.el.querySelector<HTMLButtonElement>('[role="switch"]')!.click()
    h.el.querySelector<HTMLElement>('.tk-switch-label')!.click()
    expect(seen).toEqual([])
    expect(h.el.querySelector<HTMLButtonElement>('[role="switch"]')!.disabled).toBe(true)
    h.dispose()
  })
  test('checked moves it without change; another prop changing keeps an un-echoed toggle', () => {
    const { kit } = kitWith(switchControl)
    const seen: boolean[] = []
    const h = kit.create('tk-switch', { checked: false, label: 'a', onChange: (v: boolean) => seen.push(v) }, 'me')
    const track = h.el.querySelector('[role="switch"]')!
    h.update({ checked: true })
    expect(track.getAttribute('aria-checked')).toBe('true')
    expect(seen).toEqual([])
    track.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    expect(track.getAttribute('aria-checked')).toBe('false')
    h.update({ label: 'b' })
    expect(track.getAttribute('aria-checked')).toBe('false')
    // Same elements throughout.
    expect(h.el.querySelector('[role="switch"]')).toBe(track)
    h.dispose()
  })
  test('the label is text, never markup', () => {
    const { kit } = kitWith(switchControl)
    const h = mount(kit, 'tk-switch', { label: TRAP })
    expect(h.el.querySelector('.tk-switch-label')!.textContent).toBe(TRAP)
    noMarkup()
  })
  test('fires a bubbling tk-change from its host', () => {
    const { kit } = kitWith(switchControl)
    const box = document.createElement('div')
    const details: unknown[] = []
    box.addEventListener('tk-change', (e) => details.push((e as CustomEvent).detail))
    const h = kit.create('tk-switch', {}, 'me')
    box.append(h.el)
    h.el.querySelector<HTMLButtonElement>('[role="switch"]')!.click()
    expect(details).toEqual([true])
    h.dispose()
  })
})

describe('tk-chip', () => {
  test('meets the component contract', () => {
    checkContract(chip)
    checkContract(chip, { pressed: true, removable: false })
    checkContract(chip, { clickable: true, tone: 'danger' })
  })
  test('a plain chip is not a button and fires nothing', () => {
    const { kit } = kitWith(chip)
    const seen: unknown[] = []
    const h = kit.create('tk-chip', { label: 'v2', onClick: (v: unknown) => seen.push(v) }, 'me')
    expect(h.el.querySelector('button')).toBeNull()
    ;(h.el.querySelector('.tk-chip-body') as HTMLElement).click()
    expect(seen).toEqual([])
    h.dispose()
  })
  test('pressed makes a toggle with aria-pressed that flips and fires click', () => {
    const { kit } = kitWith(chip)
    const seen: unknown[] = []
    const h = kit.create('tk-chip', { label: 'Errors', pressed: false, onClick: (v: unknown) => seen.push(v) }, 'me')
    const body = h.el.querySelector<HTMLButtonElement>('button.tk-chip-body')!
    expect(body.getAttribute('aria-pressed')).toBe('false')
    body.click()
    expect(seen).toEqual([true])
    expect(body.getAttribute('aria-pressed')).toBe('true')
    expect(h.el.querySelector('.tk-chip-root')!.getAttribute('data-tk-state')).toBe('pressed')
    // The consumer echoes the press, then turns it off: no events from props.
    h.update({ pressed: true })
    h.update({ pressed: false })
    expect(body.getAttribute('aria-pressed')).toBe('false')
    expect(seen).toEqual([true])
    h.dispose()
  })
  test('clickable fires click with no state; turning it off makes it plain again', () => {
    const { kit } = kitWith(chip)
    const seen: unknown[] = []
    const h = kit.create('tk-chip', { label: 'Open', clickable: true, onClick: (v: unknown) => seen.push(v) }, 'me')
    const label = h.el.querySelector('.tk-chip-label')
    const body = h.el.querySelector<HTMLButtonElement>('button.tk-chip-body')!
    expect(body.hasAttribute('aria-pressed')).toBe(false)
    body.click()
    expect(seen).toEqual([null])
    h.update({ clickable: false })
    expect(h.el.querySelector('button')).toBeNull()
    // The label element is the same one, moved into the new body.
    expect(h.el.querySelector('.tk-chip-label')).toBe(label)
    h.dispose()
  })
  test('removable shows a named × that fires remove; so do Delete and Backspace', () => {
    const { kit } = kitWith(chip)
    const seen: unknown[] = []
    const h = kit.create('tk-chip', { label: 'alpha', removable: true, onRemove: (v: unknown) => seen.push(v) }, 'me')
    const x = h.el.querySelector<HTMLButtonElement>('.tk-chip-x')!
    expect(x.getAttribute('aria-label')).toBe('Remove alpha')
    x.click()
    key(x, 'Delete')
    key(x, 'Backspace')
    key(x, 'a')
    expect(seen).toEqual(['alpha', 'alpha', 'alpha'])
    h.update({ removable: false })
    expect(h.el.querySelector('.tk-chip-x')).toBeNull()
    h.dispose()
  })
  test('disabled fires nothing', () => {
    const { kit } = kitWith(chip)
    const seen: unknown[] = []
    const h = kit.create('tk-chip', { label: 'a', pressed: false, removable: true, disabled: true, onClick: (v: unknown) => seen.push(v), onRemove: (v: unknown) => seen.push(v) }, 'me')
    h.el.querySelector<HTMLButtonElement>('.tk-chip-body')!.click()
    h.el.querySelector<HTMLButtonElement>('.tk-chip-x')!.click()
    key(h.el.querySelector('.tk-chip-x')!, 'Delete')
    expect(seen).toEqual([])
    h.dispose()
  })
  test('tone and title are attributes; the label is text', () => {
    const { kit } = kitWith(chip)
    const h = mount(kit, 'tk-chip', { label: TRAP, title: TRAP, tone: 'warn', removable: true })
    const root = h.el.querySelector('.tk-chip-root')!
    expect(root.getAttribute('data-tone')).toBe('warn')
    expect(root.getAttribute('title')).toBe(TRAP)
    expect(h.el.querySelector('.tk-chip-label')!.textContent).toBe(TRAP)
    noMarkup()
  })
})

describe('tk-number-stepper', () => {
  test('meets the component contract', () => {
    checkContract(numberStepper)
    checkContract(numberStepper, { quick: [], value: undefined })
  })
  test('typing fires input only; Enter commits once, clamped', () => {
    const { kit } = kitWith(numberStepper)
    const changes: number[] = []
    const inputs: string[] = []
    const h = mount(kit, 'tk-number-stepper', { value: 5, min: 0, max: 10, onChange: (v: number) => changes.push(v), onInput: (t: string) => inputs.push(t) })
    const input = h.el.querySelector<HTMLInputElement>('input')!
    expect(input.value).toBe('5')
    expect(input.getAttribute('role')).toBe('spinbutton')
    expect(input.getAttribute('inputmode')).toBe('decimal')
    type(input, '7')
    type(input, '72')
    expect(inputs).toEqual(['7', '72'])
    expect(changes).toEqual([])
    key(input, 'Enter')
    expect(changes).toEqual([10])
    expect(input.value).toBe('10')
    // The same number again is no change.
    type(input, '10.0')
    key(input, 'Enter')
    expect(changes).toEqual([10])
    expect(input.getAttribute('aria-valuenow')).toBe('10')
  })
  test('leaving the field commits; what isn\'t a number is put back', () => {
    const { kit } = kitWith(numberStepper)
    const changes: number[] = []
    const h = mount(kit, 'tk-number-stepper', { value: 3, onChange: (v: number) => changes.push(v) })
    const input = h.el.querySelector<HTMLInputElement>('input')!
    input.focus()
    type(input, '4')
    input.blur()
    expect(changes).toEqual([4])
    input.focus()
    type(input, 'four')
    input.blur()
    expect(changes).toEqual([4])
    expect(input.value).toBe('4')
    input.focus()
    type(input, '')
    input.blur()
    expect(input.value).toBe('4')
  })
  test('Escape puts back what was typed, and only then stops there', () => {
    const { kit } = kitWith(numberStepper)
    const changes: number[] = []
    const box = document.createElement('div')
    let reached = 0
    box.addEventListener('keydown', () => reached++)
    const h = kit.create('tk-number-stepper', { value: 1, onChange: (v: number) => changes.push(v) }, 'me')
    box.append(h.el)
    const input = h.el.querySelector<HTMLInputElement>('input')!
    type(input, '9')
    key(input, 'Escape')
    expect(input.value).toBe('1')
    expect(reached).toBe(0)
    key(input, 'Escape')
    expect(reached).toBe(1)
    expect(changes).toEqual([])
    h.dispose()
  })
  test('arrow keys step (Shift for ten) within the limits; the buttons follow the limits', () => {
    const { kit } = kitWith(numberStepper)
    const changes: number[] = []
    const h = kit.create('tk-number-stepper', { value: 10, min: 0, max: 10, onChange: (v: number) => changes.push(v) }, 'me')
    const input = h.el.querySelector<HTMLInputElement>('input')!
    const [dec, inc] = [...h.el.querySelectorAll<HTMLButtonElement>('.tk-stepper-btn')]
    expect(inc!.disabled).toBe(true)
    expect(dec!.disabled).toBe(false)
    expect(key(input, 'ArrowUp').defaultPrevented).toBe(true)
    expect(changes).toEqual([])
    key(input, 'ArrowDown')
    key(input, 'ArrowDown', { shiftKey: true })
    expect(changes).toEqual([9, 0])
    expect(dec!.disabled).toBe(true)
    key(input, 'PageUp')
    expect(changes).toEqual([9, 0, 10])
    h.dispose()
  })
  test('− and + step from half-typed text and keep focus in the field', () => {
    const { kit } = kitWith(numberStepper)
    const changes: number[] = []
    const h = mount(kit, 'tk-number-stepper', { value: 1, step: 2, onChange: (v: number) => changes.push(v) })
    const input = h.el.querySelector<HTMLInputElement>('input')!
    const [dec, inc] = [...h.el.querySelectorAll<HTMLButtonElement>('.tk-stepper-btn')]
    expect(dec!.tabIndex).toBe(-1)
    const down = new window.MouseEvent('mousedown', { bubbles: true, cancelable: true })
    inc!.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    type(input, '20')
    inc!.click()
    expect(changes).toEqual([22])
    dec!.dispatchEvent(new window.MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect(changes).toEqual([22, 2])
  })
  test('precision comes from the step unless given', () => {
    const { kit } = kitWith(numberStepper)
    const changes: number[] = []
    const h = kit.create('tk-number-stepper', { value: 1, step: 0.25, onChange: (v: number) => changes.push(v) }, 'me')
    const input = h.el.querySelector<HTMLInputElement>('input')!
    expect(input.value).toBe('1.00')
    key(input, 'ArrowUp')
    expect(input.value).toBe('1.25')
    type(input, '1.333')
    key(input, 'Enter')
    expect(changes).toEqual([1.25, 1.33])
    h.update({ precision: 0 })
    expect(input.value).toBe('1')
    h.dispose()
  })
  test('quick picks set the value and mark the current one; the same list keeps its buttons', () => {
    const { kit } = kitWith(numberStepper)
    const changes: number[] = []
    const h = kit.create('tk-number-stepper', { value: 100, quick: [20, 100, 500], max: 300, onChange: (v: number) => changes.push(v) }, 'me')
    const picks = () => [...h.el.querySelectorAll<HTMLButtonElement>('.tk-stepper-pick')]
    expect(picks().map((b) => b.textContent)).toEqual(['20', '100', '500'])
    expect(picks()[1]!.getAttribute('aria-current')).toBe('true')
    picks()[0]!.click()
    expect(changes).toEqual([20])
    expect(picks()[0]!.getAttribute('aria-current')).toBe('true')
    expect(picks()[1]!.hasAttribute('aria-current')).toBe(false)
    // Picks are kept within the limits too.
    picks()[2]!.click()
    expect(changes).toEqual([20, 300])
    const first = picks()[0]
    h.update({ quick: [20, 100, 500] })
    expect(picks()[0]).toBe(first)
    h.update({ quick: [] })
    expect(h.el.querySelector('.tk-stepper-quick')).toBeNull()
    h.dispose()
  })
  test('a unit is shown, read out and may be typed', () => {
    const { kit } = kitWith(numberStepper)
    const changes: number[] = []
    const h = kit.create('tk-number-stepper', { value: 5, unit: 'runs', onChange: (v: number) => changes.push(v) }, 'me')
    const input = h.el.querySelector<HTMLInputElement>('input')!
    expect(h.el.querySelector('.tk-stepper-unit')!.textContent).toBe('runs')
    expect(input.getAttribute('aria-valuetext')).toBe('5 runs')
    type(input, '15 runs')
    key(input, 'Enter')
    expect(changes).toEqual([15])
    h.dispose()
  })
  test('the value prop shows without firing change; disabled stops stepping', () => {
    const { kit } = kitWith(numberStepper)
    const changes: number[] = []
    const h = kit.create('tk-number-stepper', { value: 1, onChange: (v: number) => changes.push(v) }, 'me')
    const input = h.el.querySelector<HTMLInputElement>('input')!
    h.update({ value: 42 })
    expect(input.value).toBe('42')
    h.update({ disabled: true })
    expect(input.disabled).toBe(true)
    key(input, 'ArrowUp')
    h.el.querySelectorAll<HTMLButtonElement>('.tk-stepper-btn')[1]!.click()
    expect(changes).toEqual([])
    h.dispose()
  })
  test('unit, label and placeholder are text', () => {
    const { kit } = kitWith(numberStepper)
    const h = mount(kit, 'tk-number-stepper', { unit: TRAP, label: TRAP, placeholder: TRAP })
    expect(h.el.querySelector('.tk-stepper-unit')!.textContent).toBe(TRAP)
    expect(h.el.querySelector('input')!.getAttribute('aria-label')).toBe(TRAP)
    noMarkup()
  })
})

describe('tk-combobox', () => {
  const fruit = ['Apple', 'Apricot', 'Banana', { value: 'cherry', label: 'Cherry', detail: 'stone fruit' }, 'Pineapple']

  test('meets the component contract', () => {
    checkContract(combobox)
    checkContract(combobox, { items: [], strict: true, filter: 'none' })
  })
  test('typing opens a listbox in the popup layer, filtered and highlighted', async () => {
    const { kit } = kitWith(combobox)
    const typed: string[] = []
    const h = mount(kit, 'tk-combobox', { items: fruit, label: 'Fruit', onInput: (t: string) => typed.push(t) })
    const input = h.el.querySelector<HTMLInputElement>('input')!
    expect(input.getAttribute('role')).toBe('combobox')
    expect(input.getAttribute('aria-autocomplete')).toBe('list')
    expect(input.getAttribute('aria-expanded')).toBe('false')
    expect(listbox()).toBeNull()
    type(input, 'ap')
    expect(typed).toEqual(['ap'])
    const list = listbox()!
    expect(list.hidden).toBe(false)
    expect(input.getAttribute('aria-expanded')).toBe('true')
    expect(input.getAttribute('aria-controls')).toBe(list.id)
    expect(list.getAttribute('aria-label')).toBe('Fruit')
    // Never put in the component's own element, or straight in <body>.
    expect(h.el.contains(list)).toBe(false)
    expect(list.parentElement).toBe(layer())
    expect(shownOptions().map((o) => o.textContent)).toEqual(['Apple', 'Apricot', 'Pineapple'])
    expect(shownOptions()[2]!.querySelector('mark')!.textContent).toBe('ap')
    // Placed in a frame: under the field, at least 160 wide (happy-dom's boxes are all 0).
    expect(list.hasAttribute('data-placing')).toBe(true)
    await settle()
    expect(list.hasAttribute('data-placing')).toBe(false)
    expect(list.getAttribute('data-side')).toBe('below')
    expect(list.style.width).toBe('160px')
    expect(list.style.top).toBe('4px')
  })
  test('arrows move the highlight, Enter picks it: select then change', () => {
    const { kit } = kitWith(combobox)
    const events: string[] = []
    const h = mount(kit, 'tk-combobox', { items: fruit, onSelect: (v: string) => events.push(`select:${v}`), onChange: (v: string) => events.push(`change:${v}`) })
    const input = h.el.querySelector<HTMLInputElement>('input')!
    type(input, 'ch')
    key(input, 'ArrowDown')
    const [first] = shownOptions()
    expect(first!.getAttribute('aria-selected')).toBe('true')
    expect(input.getAttribute('aria-activedescendant')).toBe(first!.id)
    expect(first!.querySelector('.tk-combo-detail')!.textContent).toBe('stone fruit')
    expect(key(input, 'Enter').defaultPrevented).toBe(true)
    expect(events).toEqual(['select:cherry', 'change:cherry'])
    expect(input.value).toBe('cherry')
    expect(input.getAttribute('aria-expanded')).toBe('false')
    expect(listbox()!.hidden).toBe(true)
    expect(input.hasAttribute('aria-activedescendant')).toBe(false)
  })
  test('ArrowDown and ArrowUp open a closed list and wrap; Home and End jump', () => {
    const { kit } = kitWith(combobox)
    const h = mount(kit, 'tk-combobox', { items: ['a', 'b', 'c'], openOnFocus: false })
    const input = h.el.querySelector<HTMLInputElement>('input')!
    const active = () => shownOptions().findIndex((o) => o.getAttribute('aria-selected') === 'true')
    key(input, 'ArrowUp')
    expect(active()).toBe(2)
    key(input, 'ArrowDown')
    expect(active()).toBe(0)
    key(input, 'End')
    expect(active()).toBe(2)
    key(input, 'Home')
    expect(active()).toBe(0)
    key(input, 'ArrowUp')
    expect(active()).toBe(2)
  })
  test('Escape only closes (the text stays), and is stopped only when it closed something', () => {
    const { kit } = kitWith(combobox)
    const h = mount(kit, 'tk-combobox', { items: fruit })
    let reached = 0
    document.body.addEventListener('keydown', () => reached++)
    const input = h.el.querySelector<HTMLInputElement>('input')!
    type(input, 'ban')
    key(input, 'Escape')
    expect(input.value).toBe('ban')
    expect(input.getAttribute('aria-expanded')).toBe('false')
    expect(reached).toBe(0)
    key(input, 'Escape')
    expect(reached).toBe(1)
    expect(input.value).toBe('ban')
  })
  test('a click on an option picks it, and pressing it keeps focus in the field', () => {
    const { kit } = kitWith(combobox)
    const picked: string[] = []
    const h = mount(kit, 'tk-combobox', { items: fruit, onSelect: (v: string) => picked.push(v) })
    const input = h.el.querySelector<HTMLInputElement>('input')!
    type(input, 'a')
    const option = shownOptions().find((o) => o.textContent === 'Banana')!
    const down = new window.MouseEvent('mousedown', { bubbles: true, cancelable: true })
    option.firstElementChild!.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    ;(option.firstElementChild as HTMLElement).click()
    expect(picked).toEqual(['Banana'])
    expect(input.value).toBe('Banana')
  })
  test('option elements are reused as the text changes', () => {
    const { kit } = kitWith(combobox)
    const h = mount(kit, 'tk-combobox', { items: fruit })
    const input = h.el.querySelector<HTMLInputElement>('input')!
    type(input, 'a')
    const before = shownOptions()
    type(input, 'ap')
    const after = shownOptions()
    expect(after[0]).toBe(before[0]!)
    expect(after.length).toBeLessThan(before.length)
    expect(after.map((o) => o.id)).toEqual(after.map((_o, i) => `${listbox()!.id}-${i}`))
  })
  test('at most maxResults options, and never more than 200', () => {
    const { kit } = kitWith(combobox)
    const many = Array.from({ length: 300 }, (_v, i) => `item ${i}`)
    const h = mount(kit, 'tk-combobox', { items: many, maxResults: 5 })
    const input = h.el.querySelector<HTMLInputElement>('input')!
    type(input, 'item')
    expect(shownOptions()).toHaveLength(5)
    h.update({ maxResults: 1000 })
    expect(shownOptions()).toHaveLength(200)
  })
  test('"No matches" when typing matches nothing; nothing when emptyText is empty', () => {
    const { kit } = kitWith(combobox)
    const h = mount(kit, 'tk-combobox', { items: fruit })
    const input = h.el.querySelector<HTMLInputElement>('input')!
    type(input, 'zzz')
    const empty = listbox()!.querySelector('.tk-combo-empty')!
    expect(empty.textContent).toBe('No matches')
    expect(input.getAttribute('aria-expanded')).toBe('true')
    h.update({ emptyText: '' })
    expect(input.getAttribute('aria-expanded')).toBe('false')
  })
  test('filter none leaves filtering to the consumer, who updates items on input', () => {
    const { kit } = kitWith(combobox)
    let handle: ComponentHandle | null = null
    const h = mount(kit, 'tk-combobox', { items: [], filter: 'none', onInput: (t: string) => handle?.update({ items: [`${t} (server)`, `${t}!`] }) })
    handle = h
    const input = h.el.querySelector<HTMLInputElement>('input')!
    type(input, 'zz')
    expect(shownOptions().map((o) => o.textContent)).toEqual(['zz (server)', 'zz!'])
    expect(shownOptions()[0]!.querySelector('mark')).toBeNull()
  })
  test('typed text is committed on Enter and on leaving the field', () => {
    const { kit } = kitWith(combobox)
    const changes: string[] = []
    const h = mount(kit, 'tk-combobox', { items: fruit, onChange: (v: string) => changes.push(v) })
    const input = h.el.querySelector<HTMLInputElement>('input')!
    input.focus()
    type(input, 'Kiwi')
    key(input, 'Enter')
    expect(changes).toEqual(['Kiwi'])
    key(input, 'Enter')
    type(input, 'Kiwis')
    input.blur()
    expect(changes).toEqual(['Kiwi', 'Kiwis'])
  })
  test('strict commits only a value from the list; other text is put back', () => {
    const { kit } = kitWith(combobox)
    const changes: string[] = []
    const h = mount(kit, 'tk-combobox', { items: fruit, strict: true, onChange: (v: string) => changes.push(v) })
    const input = h.el.querySelector<HTMLInputElement>('input')!
    type(input, 'Kiwi')
    key(input, 'Enter')
    expect(changes).toEqual([])
    expect(input.value).toBe('')
    type(input, 'CHERRY')
    key(input, 'Enter')
    expect(changes).toEqual(['cherry'])
    expect(input.value).toBe('cherry')
  })
  test('focus opens it (unless openOnFocus is off); minChars holds it back', () => {
    const { kit } = kitWith(combobox)
    const a = mount(kit, 'tk-combobox', { items: fruit })
    const inputA = a.el.querySelector<HTMLInputElement>('input')!
    inputA.focus()
    expect(inputA.getAttribute('aria-expanded')).toBe('true')
    expect(shownOptions()).toHaveLength(5)
    inputA.blur()
    expect(inputA.getAttribute('aria-expanded')).toBe('false')
    const b = mount(kit, 'tk-combobox', { items: fruit, openOnFocus: false, minChars: 2 })
    const inputB = b.el.querySelector<HTMLInputElement>('input')!
    inputB.focus()
    expect(inputB.getAttribute('aria-expanded')).toBe('false')
    type(inputB, 'a')
    expect(inputB.getAttribute('aria-expanded')).toBe('false')
    type(inputB, 'ap')
    expect(inputB.getAttribute('aria-expanded')).toBe('true')
    type(inputB, 'a')
    expect(inputB.getAttribute('aria-expanded')).toBe('false')
  })
  test('one capturing pointerdown listener on the document, only while the list shows', () => {
    const { kit } = kitWith(combobox)
    const added: { type: string; options: AddEventListenerOptions }[] = []
    const real = document.addEventListener.bind(document)
    ;(document as unknown as { addEventListener: typeof document.addEventListener }).addEventListener = ((type: string, fn: EventListener, options: AddEventListenerOptions) => {
      added.push({ type, options })
      real(type, fn, options)
    }) as typeof document.addEventListener
    try {
      const h = mount(kit, 'tk-combobox', { items: fruit })
      const input = h.el.querySelector<HTMLInputElement>('input')!
      expect(added).toEqual([])
      type(input, 'a')
      type(input, 'ap')
      const downs = added.filter((a) => a.type === 'pointerdown')
      expect(downs).toHaveLength(1)
      expect(downs[0]!.options.capture).toBe(true)
      expect(downs[0]!.options.signal!.aborted).toBe(false)
      // A press elsewhere closes it, and the listener goes.
      document.body.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true }))
      expect(input.getAttribute('aria-expanded')).toBe('false')
      expect(downs[0]!.options.signal!.aborted).toBe(true)
      // A press inside (the field) doesn't close it.
      type(input, 'a')
      input.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true }))
      expect(input.getAttribute('aria-expanded')).toBe('true')
      h.dispose()
      expect(added.filter((a) => a.type === 'pointerdown').every((a) => a.options.signal!.aborted)).toBe(true)
    } finally {
      delete (document as unknown as { addEventListener?: unknown }).addEventListener
    }
  })
  test('dispose takes the list, the layer and the size watch away', async () => {
    const { kit } = kitWith(combobox)
    const h = kit.create('tk-combobox', { items: fruit }, 'me')
    document.body.append(h.el)
    type(h.el.querySelector<HTMLInputElement>('input')!, 'a')
    await settle()
    expect(listbox()).not.toBeNull()
    expect(FakeResizeObserver.all.size).toBe(1)
    h.dispose()
    h.el.remove()
    expect(layer()).toBeNull()
    expect(FakeResizeObserver.all.size).toBe(0)
    expect(kit.bindings.size).toBe(0)
  })
  test('a field taken out of the page closes its list on the next frame', async () => {
    const { kit } = kitWith(combobox)
    const h = mount(kit, 'tk-combobox', { items: fruit })
    const input = h.el.querySelector<HTMLInputElement>('input')!
    type(input, 'a')
    h.el.remove()
    await settle()
    expect(listbox()!.hidden).toBe(true)
  })
  test('clearable: an × that empties the field, shown only with text', () => {
    const { kit } = kitWith(combobox)
    const events: string[] = []
    const h = mount(kit, 'tk-combobox', { items: fruit, value: 'Apple', clearable: true, onInput: (t: string) => events.push(`input:${t}`), onChange: (v: string) => events.push(`change:${v}`) })
    const clear = h.el.querySelector<HTMLButtonElement>('.tk-combo-clear')!
    expect(clear.hidden).toBe(false)
    expect(clear.tabIndex).toBe(-1)
    clear.click()
    expect(h.el.querySelector('input')!.value).toBe('')
    expect(events).toEqual(['input:', 'change:'])
    expect(clear.hidden).toBe(true)
    h.update({ clearable: false })
    expect(h.el.querySelector('.tk-combo-clear')).toBeNull()
  })
  test('the value prop sets the text without events; disabled closes and blocks', () => {
    const { kit } = kitWith(combobox)
    const events: string[] = []
    const h = mount(kit, 'tk-combobox', { items: fruit, onChange: (v: string) => events.push(v), onInput: (v: string) => events.push(v) })
    const input = h.el.querySelector<HTMLInputElement>('input')!
    h.update({ value: 'Banana' })
    expect(input.value).toBe('Banana')
    type(input, 'a')
    h.update({ disabled: true })
    expect(input.disabled).toBe(true)
    expect(input.getAttribute('aria-expanded')).toBe('false')
    key(input, 'ArrowDown')
    expect(input.getAttribute('aria-expanded')).toBe('false')
    expect(events).toEqual(['a'])
  })
  test('labels, details and values are text, never markup', () => {
    const { kit } = kitWith(combobox)
    const h = mount(kit, 'tk-combobox', { items: [{ value: TRAP, label: TRAP, detail: TRAP }], placeholder: TRAP, label: TRAP, emptyText: TRAP })
    const input = h.el.querySelector<HTMLInputElement>('input')!
    type(input, '<img')
    expect(shownOptions()[0]!.querySelector('.tk-combo-label')!.textContent).toBe(TRAP)
    type(input, 'nothing like it')
    expect(listbox()!.querySelector('.tk-combo-empty')!.textContent).toBe(TRAP)
    noMarkup()
  })
})

describe('tk-tag-input', () => {
  const tagKit = () => kitWith(chip, combobox, tagInput)
  const fieldOf = (h: ComponentHandle) => h.el.querySelector<HTMLInputElement>('[role="combobox"]')!
  const chipsOf = (h: ComponentHandle) => [...h.el.querySelectorAll('.tk-chip-label')].map((e) => e.textContent)

  test('meets the component contract, alone (its parts missing) and with them', () => {
    checkContract(tagInput)
    const { kit, logs } = tagKit()
    const h = kit.create('tk-tag-input', tagInput.example, 'test')
    expect(h.state).toBe('ready')
    expect(chipsOf(h)).toEqual(['ui', 'performance'])
    h.dispose()
    expect(kit.bindings.size).toBe(0)
    expect(logs.filter((l) => l.includes(':error:'))).toEqual([])
  })
  test('without tk-chip and tk-combobox it shows their placeholders, and fills in when they arrive', () => {
    const { kit, logs } = kitWith(tagInput)
    const h = kit.create('tk-tag-input', { tags: ['a'] }, 'me')
    expect(h.el.querySelectorAll('.tk-component-missing')).toHaveLength(2)
    expect(logs.some((l) => l.includes('tk-chip'))).toBe(true)
    kit.register('tk', true, chip)
    kit.register('tk', true, combobox)
    expect(h.el.querySelectorAll('.tk-component-missing')).toHaveLength(0)
    expect(chipsOf(h)).toEqual(['a'])
    h.dispose()
  })
  test('a separator adds what is before it; pasting several adds them all but the last', () => {
    const { kit } = tagKit()
    const events: string[] = []
    const h = mount(kit, 'tk-tag-input', { tags: ['ui'], onAdd: (t: string) => events.push(`add:${t}`), onChange: (t: string[]) => events.push(`change:${t.join('|')}`) })
    const field = fieldOf(h)
    type(field, 'docs')
    expect(events).toEqual([])
    type(field, 'docs,')
    expect(events).toEqual(['add:docs', 'change:ui|docs'])
    expect(field.value).toBe('')
    // A second separator straight after (the field is emptied again).
    type(field, 'tests,')
    expect(field.value).toBe('')
    type(field, 'a, b, c')
    expect(chipsOf(h)).toEqual(['ui', 'docs', 'tests', 'a', 'b'])
    expect(field.value).toBe('c')
  })
  test('Enter adds the typed text, again and again; a duplicate stays in the field', () => {
    const { kit } = tagKit()
    const changes: string[][] = []
    const h = mount(kit, 'tk-tag-input', { tags: [], onChange: (t: string[]) => changes.push(t) })
    const field = fieldOf(h)
    type(field, 'x')
    expect(key(field, 'Enter').defaultPrevented).toBe(true)
    type(field, 'y')
    key(field, 'Enter')
    expect(changes).toEqual([['x'], ['x', 'y']])
    expect(field.value).toBe('')
    type(field, 'x')
    key(field, 'Enter')
    expect(changes).toHaveLength(2)
    expect(field.value).toBe('x')
    // An empty field: Enter adds nothing.
    type(field, '')
    key(field, 'Enter')
    expect(changes).toHaveLength(2)
  })
  test('leaving the field keeps half-typed text instead of adding it', () => {
    const { kit } = tagKit()
    const changes: string[][] = []
    const h = mount(kit, 'tk-tag-input', { onChange: (t: string[]) => changes.push(t) })
    const field = fieldOf(h)
    field.focus()
    type(field, 'half')
    field.blur()
    expect(changes).toEqual([])
    expect(field.value).toBe('half')
  })
  test('picking a suggestion adds it once; taken suggestions are not offered', () => {
    const { kit } = tagKit()
    const changes: string[][] = []
    const h = mount(kit, 'tk-tag-input', { tags: ['ui'], suggestions: ['ui', 'docs', { value: 'perf', label: 'Performance' }], onChange: (t: string[]) => changes.push(t) })
    const field = fieldOf(h)
    field.focus()
    expect(shownOptions().map((o) => o.textContent)).toEqual(['docs', 'Performance'])
    type(field, 'perf')
    key(field, 'ArrowDown')
    key(field, 'Enter')
    expect(changes).toEqual([['ui', 'perf']])
    expect(field.value).toBe('')
    // A suggestion's label typed out adds its value.
    type(field, 'DOCS')
    key(field, 'Escape')
    key(field, 'Enter')
    expect(changes[1]).toEqual(['ui', 'perf', 'docs'])
  })
  test('allowNew false only takes suggestions; max stops adding', () => {
    const { kit } = tagKit()
    const h = mount(kit, 'tk-tag-input', { tags: ['a'], suggestions: ['a', 'b', 'c'], allowNew: false, max: 2 })
    const field = fieldOf(h)
    type(field, 'zzz')
    key(field, 'Escape')
    key(field, 'Enter')
    expect(chipsOf(h)).toEqual(['a'])
    type(field, 'b')
    key(field, 'Escape')
    key(field, 'Enter')
    expect(chipsOf(h)).toEqual(['a', 'b'])
    expect(h.el.querySelector('.tk-tags')!.hasAttribute('data-full')).toBe(true)
    type(field, 'c')
    key(field, 'Escape')
    key(field, 'Enter')
    expect(chipsOf(h)).toEqual(['a', 'b'])
  })
  test('Backspace in the empty field removes the last tag; not while there is text', () => {
    const { kit } = tagKit()
    const events: string[] = []
    const h = mount(kit, 'tk-tag-input', { tags: ['a', 'b'], onRemove: (t: string) => events.push(`remove:${t}`), onChange: (t: string[]) => events.push(`change:${t.join('|')}`) })
    const field = fieldOf(h)
    type(field, 'x')
    key(field, 'Backspace')
    expect(events).toEqual([])
    type(field, '')
    key(field, 'Backspace')
    expect(events).toEqual(['remove:b', 'change:a'])
    expect(chipsOf(h)).toEqual(['a'])
  })
  test('a chip\'s × removes that very chip, even among duplicates', () => {
    const { kit } = tagKit()
    const changes: string[][] = []
    const h = mount(kit, 'tk-tag-input', { tags: ['a', 'a', 'b'], duplicates: true, onChange: (t: string[]) => changes.push(t) })
    const xs = [...h.el.querySelectorAll<HTMLButtonElement>('.tk-chip-x')]
    expect(xs).toHaveLength(3)
    xs[1]!.click()
    expect(changes).toEqual([['a', 'b']])
    expect(h.el.querySelectorAll('.tk-chip-root')).toHaveLength(2)
  })
  test('the tags prop only adds, moves or removes the chips that differ', () => {
    const { kit } = tagKit()
    const h = mount(kit, 'tk-tag-input', { tags: ['a', 'b', 'c'] })
    const hostOf = (label: string) => [...h.el.querySelectorAll('.tk-chip-label')].find((e) => e.textContent === label)!.closest('[data-tk-component="tk-chip"]')
    const [a, b, c] = [hostOf('a'), hostOf('b'), hostOf('c')]
    h.update({ tags: ['a', 'b', 'c'] })
    expect(hostOf('a')).toBe(a)
    h.update({ tags: ['c', 'a', 'd', 'b'] })
    expect(chipsOf(h)).toEqual(['c', 'a', 'd', 'b'])
    expect([hostOf('a'), hostOf('b'), hostOf('c')]).toEqual([a, b, c])
    // The field stays last.
    expect(h.el.querySelector('.tk-tags')!.lastElementChild!.getAttribute('data-tk-component')).toBe('tk-combobox')
    h.update({ tags: ['d'] })
    expect(chipsOf(h)).toEqual(['d'])
    expect(kit.bindings.size).toBe(1 + 1 + 1) // the tag input, its field and one chip
  })
  test('its parts\' events stop inside; outside only the tag input\'s own are heard', () => {
    const { kit } = tagKit()
    const box = document.createElement('div')
    document.body.append(box)
    const heard: string[] = []
    for (const t of ['tk-change', 'tk-input', 'tk-select', 'tk-remove', 'tk-add', 'tk-click']) {
      box.addEventListener(t, (e) => heard.push(`${t}:${JSON.stringify((e as CustomEvent).detail)}`))
    }
    const h = kit.create('tk-tag-input', { tags: ['a'] }, 'me')
    box.append(h.el)
    live.push(h)
    const field = fieldOf(h)
    type(field, 'b')
    key(field, 'Enter')
    h.el.querySelector<HTMLButtonElement>('.tk-chip-x')!.click()
    expect(heard).toEqual(['tk-add:"b"', 'tk-change:["a","b"]', 'tk-remove:"a"', 'tk-change:["b"]'])
    box.remove()
  })
  test('disabled: no × buttons and a disabled field', () => {
    const { kit } = tagKit()
    const h = mount(kit, 'tk-tag-input', { tags: ['a'], disabled: true })
    expect(h.el.querySelector('.tk-chip-x')).toBeNull()
    expect(fieldOf(h).disabled).toBe(true)
    h.update({ disabled: false })
    expect(h.el.querySelector('.tk-chip-x')).not.toBeNull()
    expect(fieldOf(h).disabled).toBe(false)
  })
  test('the placeholder shows only while there are no tags; tags are text', () => {
    const { kit } = tagKit()
    const h = mount(kit, 'tk-tag-input', { tags: [TRAP], placeholder: 'Add one', label: TRAP })
    expect(fieldOf(h).placeholder).toBe('')
    expect(chipsOf(h)).toEqual([TRAP])
    h.update({ tags: [] })
    expect(fieldOf(h).placeholder).toBe('Add one')
    noMarkup()
  })
  test('dispose leaves nothing behind', async () => {
    const { kit } = tagKit()
    const h = kit.create('tk-tag-input', { tags: ['a', 'b'], suggestions: ['c'] }, 'me')
    document.body.append(h.el)
    fieldOf(h).focus()
    await settle()
    expect(listbox()).not.toBeNull()
    h.dispose()
    h.el.remove()
    expect(kit.bindings.size).toBe(0)
    expect(layer()).toBeNull()
    expect(FakeResizeObserver.all.size).toBe(0)
  })
})
