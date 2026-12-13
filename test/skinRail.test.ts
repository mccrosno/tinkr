// view:rail: the view-model builder (pure), the helpers that feed it, and Tinkr's own rail
// drawn from it (every class, part and test id the Vue markup has, the pin drop target,
// the two forms, patching, ports).

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createBinder } from '../src/kit/model/bundle'
import { hostSkin } from '../src/kit/skin/host'
import { SkinRegistry } from '../src/kit/skin/registry'
import { railBox, railContract, railTarget, railVM, RAIL_EXAMPLE_INPUT, RAIL_PORTS, type RailActions, type RailVM } from '../src/kit/skin/targets/rail'
import { pinInputs, railHeight } from '../src/views/rail/input'
import { installDom } from './dom'

let dom: ReturnType<typeof installDom>
beforeAll(() => void (dom = installDom()))
afterAll(() => dom.uninstall())

function recorder() {
  const calls: string[] = []
  const act: RailActions = { press: (id) => void calls.push(`press ${id}`), toggleList: (el) => void calls.push(`list ${el.tagName}`), collapse: () => void calls.push('collapse'), grab: (_e, id) => void calls.push(`grab ${id}`) }
  return { calls, act }
}

describe('railVM', () => {
  test('one bundle per pin, keyed by panel, with the attributes e2e scripts and themes look for', () => {
    const { act } = recorder()
    const vm = railVM(RAIL_EXAMPLE_INPUT, act)
    expect(vm.pins.map((p) => p.key)).toEqual(['pin:chat', 'pin:files', 'pin:editor', 'pin:terminal', 'pin:console'])
    const chat = vm.pins[0]!.button
    expect(chat.needs).toBe('button')
    expect(chat.attrs).toMatchObject({ 'data-pin': 'chat', 'data-tk-part': 'rail.button', 'data-tk-panel': 'chat', 'data-tk-state': 'active', 'aria-pressed': 'true', 'aria-label': 'Chat', title: 'Chat' })
    expect(vm.pins[1]!.button.attrs['data-tk-state']).toBeNull()
    expect(vm.pins[1]!.button.attrs['aria-pressed']).toBe('false')
    expect(vm.add.button.attrs).toMatchObject({ 'data-testid': 'all-panels', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-label': 'All panels' })
    expect(vm.collapse.button.attrs).toMatchObject({ 'data-testid': 'rail-collapse', title: 'Collapse the side bar (Ctrl+B)' })
  })

  test('a badge is a bundle with the test id, and names the pin "needs attention"', () => {
    const vm = railVM(RAIL_EXAMPLE_INPUT, recorder().act)
    const console_ = vm.pins[4]!
    expect(console_.hasBadge).toBe(true)
    expect(console_.badge.attrs['data-testid']).toBe('rail-badge')
    expect(console_.button.attrs['aria-label']).toBe('Console, needs attention')
    expect(vm.pins[0]!.hasBadge).toBe(false)
  })

  test('a panel with nothing to show says so, and is aria-disabled unless it is on screen', () => {
    const base = RAIL_EXAMPLE_INPUT.pins[1]!
    const off = railVM({ ...RAIL_EXAMPLE_INPUT, pins: [{ ...base, enabled: false }, { ...base, id: 'x', enabled: false, shown: true }] }, recorder().act)
    expect(off.pins[0]!.button.attrs.title).toBe('Files (nothing to show)')
    expect(off.pins[0]!.button.attrs['aria-disabled']).toBe('true')
    expect(off.pins[0]!.disabled).toBe(true)
    expect(off.pins[1]!.button.attrs['aria-disabled']).toBe('false')
  })

  test('the root is the pin drop target, and carries the stacked form\'s box only when stacked', () => {
    const rail = railVM(RAIL_EXAMPLE_INPUT, recorder().act)
    expect(rail.form).toBe('rail')
    expect(rail.root.attrs).toMatchObject({ 'data-tk-part': 'rail', 'data-pin-target': '', 'aria-label': 'Pinned panels', 'data-tk-state': null, style: null })
    const stacked = railVM({ ...RAIL_EXAMPLE_INPUT, box: { width: 168, height: 330 } }, recorder().act)
    expect(stacked.form).toBe('stacked')
    expect(stacked.root.attrs['data-tk-state']).toBe('stacked')
    expect(stacked.root.attrs.style).toBe(railBox({ width: 168, height: 330 }))
    expect(railBox({ width: 168, height: 330 })).toBe('left: var(--tk-gap); top: 0px; width: 168px; height: 330px')
  })

  test('handlers act on the panel, the anchor and the rail', () => {
    const { calls, act } = recorder()
    const vm = railVM(RAIL_EXAMPLE_INPUT, act)
    const el = document.createElement('button')
    vm.pins[2]!.button.on.click!(new Event('click'), el)
    vm.add.button.on.click!(new Event('click'), el)
    vm.collapse.button.on.click!(new Event('click'), el)
    expect(calls).toEqual(['press editor', 'list BUTTON', 'collapse'])
  })

  test('an icon that is an image file has no path: the pin gets its first letter', () => {
    const vm = railVM({ ...RAIL_EXAMPLE_INPUT, pins: [{ id: 'p', title: 'plugin', iconPath: null, enabled: true, shown: false, badge: false }] }, recorder().act)
    expect(vm.pins[0]!.icon).toBeNull()
    expect(vm.pins[0]!.letter).toBe('P')
  })

  test('keeps what did not change: the same input gives the same VM, one pin changing keeps the others', () => {
    const { act } = recorder()
    const a = railVM(RAIL_EXAMPLE_INPUT, act)
    expect(railVM({ ...RAIL_EXAMPLE_INPUT }, act, a)).toBe(a)
    const pins = RAIL_EXAMPLE_INPUT.pins.map((p, i) => (i === 1 ? { ...p, shown: true } : p))
    const b = railVM({ ...RAIL_EXAMPLE_INPUT, pins }, act, a)
    expect(b).not.toBe(a)
    expect(b.pins[0]).toBe(a.pins[0]!)
    expect(b.pins[1]).not.toBe(a.pins[1]!)
    expect(b.pins[2]).toBe(a.pins[2]!)
    expect(b.add).toBe(a.add)
    expect(Object.isFrozen(b)).toBe(true)
  })

  test('an empty pin list is a list, with or without a previous VM', () => {
    const none = railVM({ ...RAIL_EXAMPLE_INPUT, pins: [] }, recorder().act)
    expect(none.pins).toEqual([])
    expect(railVM({ ...RAIL_EXAMPLE_INPUT, pins: [] }, recorder().act, none).pins).toEqual([])
  })

  test('the contract lists a fixture for each case the task named', () => {
    const fixtures = railContract.fixtures!
    expect(fixtures.some((v) => v.pins.length === 0)).toBe(true)
    expect(fixtures.some((v) => v.pins.length === 1)).toBe(true)
    expect(fixtures.some((v) => v.pins.length > 10)).toBe(true)
    expect(fixtures.some((v) => v.pins.some((p) => p.hasBadge))).toBe(true)
    expect(fixtures.some((v) => v.pins.some((p) => p.active))).toBe(true)
    expect(fixtures.some((v) => v.add.open)).toBe(true)
    expect(new Set([railContract.example, ...fixtures].map((v) => v.form))).toEqual(new Set(['rail', 'stacked']))
  })
})

describe('input helpers', () => {
  test('pinInputs reads path icons (redrawn when a theme redraws them) and gives image icons no path', () => {
    const pinned = [
      { id: 'a', title: 'A', icon: { path: 'M1 1' }, enabled: true, shown: false, badge: false },
      { id: 'b', title: 'B', icon: { url: 'x.svg' }, enabled: false, shown: true, badge: true },
      { id: 'c', title: 'C', icon: null, enabled: true, shown: false, badge: false },
    ]
    expect(pinInputs(pinned).map((p) => p.iconPath)).toEqual(['M1 1', null, null])
    expect(pinInputs(pinned, (d) => `${d}!`)[0]!.iconPath).toBe('M1 1!')
    expect(pinInputs(pinned)[1]).toMatchObject({ id: 'b', enabled: false, shown: true, badge: true })
  })

  test('the labelled form is tall enough for every pin, "All panels" and the foot; the strip needs none', () => {
    expect(railHeight('stacked', 6, 45)).toBe(7 * 34 + 45 + 13)
    expect(railHeight('stacked', 0, 90)).toBe(34 + 90 + 13)
    expect(railHeight('rail', 6, 45)).toBe(0)
  })
})

describe('Tinkr\'s rail, drawn from the VM', () => {
  function draw(vm: RailVM) {
    const registry = new SkinRegistry({ log() {}, notify() {} })
    registry.addTarget(railTarget)
    const ports: Record<string, HTMLElement> = {}
    for (const name of RAIL_PORTS) {
      const p = document.createElement('div')
      p.setAttribute('data-tk-port', name)
      ports[name] = p
    }
    const abort = new AbortController()
    let current = vm
    const host = hostSkin<RailVM>({ registry, target: 'view:rail', vm: () => current, binder: createBinder(), ports, signal: abort.signal, scoped: true, trustDefault: false })
    const box = document.createElement('div')
    box.append(host.el)
    document.body.append(box)
    return { box, host, set: (next: RailVM) => ((current = next), host.patch()), done: () => (abort.abort(), box.remove()) }
  }

  test('the strip: the classes, parts and test ids PanelRail.vue has', () => {
    const { calls, act } = recorder()
    const m = draw(railVM({ ...RAIL_EXAMPLE_INPUT, dropOver: true }, act))
    const nav = m.box.querySelector('nav.rail')!
    expect(nav.classList.contains('over')).toBe(true)
    expect(nav.classList.contains('stacked')).toBe(false)
    expect(nav.hasAttribute('data-pin-target')).toBe(true)
    expect(nav.getAttribute('data-tk-part')).toBe('rail')
    expect(nav.querySelectorAll('.pins > button.tk-icon-button.pin[data-tk-part="rail.button"]').length).toBe(5)
    expect(nav.querySelector('.pin[data-pin="chat"]')!.getAttribute('data-tk-state')).toBe('active')
    expect(nav.querySelectorAll('[data-testid="rail-badge"].badge').length).toBe(1)
    expect(nav.querySelector('.divider')).not.toBeNull()
    expect(nav.querySelector('.label')).toBeNull()
    expect(nav.querySelector('button.add[data-testid="all-panels"]')).not.toBeNull()
    expect(nav.querySelector('.foot [data-testid="rail-collapse"]')).not.toBeNull()
    for (const name of RAIL_PORTS) expect(nav.querySelector(`.foot [data-tk-port="${name}"]`)).not.toBeNull()
    ;(nav.querySelector('.pin[data-pin="files"]') as HTMLElement).click()
    ;(nav.querySelector('[data-testid="all-panels"]') as HTMLElement).click()
    ;(nav.querySelector('[data-testid="rail-collapse"]') as HTMLElement).click()
    expect(calls).toEqual(['press files', 'list BUTTON', 'collapse'])
    m.done()
  })

  test('the labelled form: stacked class and state, a label on each row, no divider, the box as style', () => {
    const m = draw(railVM({ ...RAIL_EXAMPLE_INPUT, box: { width: 168, height: 330 } }, recorder().act))
    const nav = m.box.querySelector('nav.rail')!
    expect(nav.classList.contains('stacked')).toBe(true)
    expect(nav.getAttribute('data-tk-state')).toBe('stacked')
    expect(nav.getAttribute('style')).toBe('left: var(--tk-gap); top: 0px; width: 168px; height: 330px')
    expect(nav.querySelectorAll('.pins .label').length).toBe(6) // five pins and "All panels"
    expect(nav.querySelector('.pin[data-pin="files"] .label')!.textContent).toBe('Files')
    expect(nav.querySelector('.divider')).toBeNull()
    m.done()
  })

  test('a patch changes the form in place and keeps the pin buttons', () => {
    const { act } = recorder()
    const first = railVM(RAIL_EXAMPLE_INPUT, act)
    const m = draw(first)
    const button = m.box.querySelector('.pin[data-pin="files"]')
    m.set(railVM({ ...RAIL_EXAMPLE_INPUT, box: { width: 168, height: 330 }, pins: RAIL_EXAMPLE_INPUT.pins.map((p) => (p.id === 'files' ? { ...p, shown: true } : p)) }, act, first))
    expect(m.box.querySelector('nav.rail')!.classList.contains('stacked')).toBe(true)
    expect(m.box.querySelector('.pin[data-pin="files"]')).toBe(button!)
    expect(button!.getAttribute('data-tk-state')).toBe('active')
    expect(button!.getAttribute('aria-pressed')).toBe('true')
    m.done()
  })

  test('an image icon draws the title\'s first letter', () => {
    const m = draw(railVM({ ...RAIL_EXAMPLE_INPUT, pins: [{ id: 'p', title: 'plugin', iconPath: null, enabled: true, shown: false, badge: false }] }, recorder().act))
    expect(m.box.querySelector('.pin .rail-letter')!.textContent).toBe('P')
    m.done()
  })
})
