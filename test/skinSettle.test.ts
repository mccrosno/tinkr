// What the protection does with states that pass or wait, found in the running app: a row
// fading in, a card further down than you've scrolled, a disabled Send that looks faded, and
// two cards that need the guard dialog at once.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Geometry } from '../src/kit/skin/conformance'
import { openGuardDialog, plainLookHeld } from '../src/kit/skin/plain'
import { QUESTION_EXAMPLE_INPUT, QUESTION_PORTS, questionTarget, questionVM } from '../src/kit/skin/targets/question'
import { stopTarget, stopVM } from '../src/kit/skin/targets/stop'
import { installDom } from './dom'
import { mountView, setupRegistry } from './protectedView'

let dom: ReturnType<typeof installDom>
beforeAll(() => void (dom = installDom()))
afterAll(() => dom.uninstall())

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const plainStyle = { display: 'block', visibility: 'visible', opacity: '1', transform: 'none', color: '', backgroundColor: '', fontSize: '13px' }

/** One 30×30 box per element at `top(el)`, hit-testing finds the element there. */
function geometry(o: { top?: (el: Element) => number; style?: (el: Element) => Partial<typeof plainStyle> & { overflowY?: string }; rect?: (el: Element) => { left: number; top: number; width: number; height: number } | null }): Geometry {
  const boxes = new Map<Element, { left: number; top: number; width: number; height: number }>()
  const geo: Geometry = {
    rect: (el) => {
      const own = o.rect?.(el)
      if (own) return own
      const box = { left: 10, top: o.top?.(el) ?? 10 + boxes.size * 40, width: 30, height: 30 }
      boxes.set(el, box)
      return box
    },
    style: (el) => ({ ...plainStyle, ...o.style?.(el) }),
    hit: (x, y) => [...boxes].reverse().find(([, b]) => x >= b.left && x < b.left + b.width && y >= b.top && y < b.top + b.height)?.[0] ?? null,
    viewport: () => ({ width: 800, height: 100000 }),
  }
  return geo
}

describe('settling', () => {
  test('a Stop that is see-through for a moment (fading in) arms once it is shown, without falling back', async () => {
    const { registry, logs } = setupRegistry(stopTarget)
    let fading = true
    const geo = geometry({ style: (el) => (el.getAttribute('data-tk-key') === 'stop' && fading ? { opacity: '0.4' } : {}) })
    const m = mountView(registry, 'tk-stop', [], stopVM({ hint: 'Stop', quiet: false }, () => {}), { geometry: geo, settleMs: 300 })
    await wait(20)
    expect(m.host.armed).toBe(false)
    fading = false
    await wait(160)
    expect(m.host.armed).toBe(true)
    expect(plainLookHeld()).toBe(false)
    expect(logs.join('\n')).not.toContain('see-through')
    m.dispose()
  })

  test('a Stop that stays see-through counts once the settling time is over', async () => {
    const { registry, logs } = setupRegistry(stopTarget)
    const geo = geometry({ style: (el) => (el.getAttribute('data-tk-key') === 'stop' ? { opacity: '0.4' } : {}) })
    const m = mountView(registry, 'tk-stop', [], stopVM({ hint: 'Stop', quiet: false }, () => {}), { geometry: geo, settleMs: 120 })
    await wait(60)
    expect(logs.join('\n')).not.toContain('see-through')
    await wait(200)
    expect(logs.join('\n')).toContain('see-through')
    expect(m.host.armed).toBe(false)
    m.dispose()
    expect(plainLookHeld()).toBe(false)
  })

  test('while its row is still animating in (stuck at the first frame in a window in the background), it waits however long that takes', async () => {
    const { registry, logs } = setupRegistry(stopTarget)
    let moving = true
    let shown = false
    const geo = { ...geometry({ style: (el) => (el.getAttribute('data-tk-key') === 'stop' && !shown ? { opacity: '0' } : {}) }), moving: () => moving }
    const m = mountView(registry, 'tk-stop', [], stopVM({ hint: 'Stop', quiet: false }, () => {}), { geometry: geo, settleMs: 60 })
    await wait(250)
    expect(m.host.armed).toBe(false)
    expect(logs).toEqual([])
    moving = false
    shown = true
    await wait(150)
    expect(m.host.armed).toBe(true)
    expect(m.host.fallback).toBeNull()
    expect(logs).toEqual([])
    m.dispose()
  })

  test('once it has stopped moving, a card still see-through counts after the settling time', async () => {
    const { registry, logs } = setupRegistry(stopTarget)
    let moving = true
    const geo = { ...geometry({ style: (el) => (el.getAttribute('data-tk-key') === 'stop' ? { opacity: '0' } : {}) }), moving: () => moving }
    const m = mountView(registry, 'tk-stop', [], stopVM({ hint: 'Stop', quiet: false }, () => {}), { geometry: geo, settleMs: 60 })
    await wait(150)
    expect(logs).toEqual([])
    moving = false
    await wait(250)
    expect(logs.join('\n')).toContain('see-through')
    m.dispose()
    expect(plainLookHeld()).toBe(false)
  })
})

describe('scrolled out of view', () => {
  test('waits unarmed with nothing falling back, and arms when it is scrolled to', async () => {
    const { registry, logs } = setupRegistry(stopTarget)
    const scroller = document.createElement('div')
    document.body.append(scroller)
    let top = 500
    const geo = geometry({
      rect: (el) => (el === scroller ? { left: 0, top: 100, width: 800, height: 200 } : null),
      top: () => top,
      style: (el) => (el === scroller ? { overflowY: 'auto' } : {}),
    })
    const m = mountView(registry, 'tk-stop', [], stopVM({ hint: 'Stop', quiet: false }, () => {}), { geometry: geo })
    scroller.append(m.box)
    await wait(20)
    expect(m.host.armed).toBe(false)
    expect(m.host.fallback).toBeNull()
    expect(logs).toEqual([])
    top = 150
    scroller.dispatchEvent(new Event('scroll'))
    await wait(20)
    expect(m.host.armed).toBe(true)
    m.dispose()
    scroller.remove()
  })

  test('a scrolling area too small to ever show it is a failure, not a wait (something squeezed the chat)', async () => {
    const { registry, logs } = setupRegistry(stopTarget)
    const scroller = document.createElement('div')
    document.body.append(scroller)
    const geo = geometry({
      rect: (el) => (el === scroller ? { left: 0, top: 100, width: 800, height: 6 } : null),
      top: () => 500,
      style: (el) => (el === scroller ? { overflowY: 'auto' } : {}),
    })
    const m = mountView(registry, 'tk-stop', [], stopVM({ hint: 'Stop', quiet: false }, () => {}), { geometry: geo })
    scroller.append(m.box)
    await wait(20)
    expect(m.host.armed).toBe(false)
    expect(logs.join('\n')).toContain("can't be scrolled into view")
    m.dispose()
    scroller.remove()
  })
})

test('a disabled action is not measured: a faded Send until you pick an answer is fine', async () => {
  const { registry, logs } = setupRegistry(questionTarget)
  const geo = geometry({ style: (el) => (el.hasAttribute('disabled') ? { opacity: '0.5' } : {}) })
  const vm = questionVM({ ...QUESTION_EXAMPLE_INPUT, canSubmit: false }, { pick() {}, back() {}, submit() {}, skip() {} })
  const m = mountView(registry, 'view:question', QUESTION_PORTS, vm, { geometry: geo })
  await wait(20)
  expect(m.box.querySelector('[data-tk-key="submit"]')!.hasAttribute('disabled')).toBe(true)
  expect(m.host.fallback).toBeNull()
  expect(logs.join('\n')).not.toContain('see-through')
  m.dispose()
})

test('two cards in the guard dialog share it, each in its own section', () => {
  const a = openGuardDialog('Claude is asking')
  const b = openGuardDialog('Stop')
  expect(document.querySelectorAll('dialog').length).toBe(1)
  expect(a.el).toBe(b.el)
  expect(a.el.getAttribute('aria-label')).toBe('Claude is asking, Stop')
  expect(a.body.getAttribute('aria-label')).toBe('Claude is asking')
  a.close()
  expect(document.querySelectorAll('dialog').length).toBe(1)
  expect(b.el.getAttribute('aria-label')).toBe('Stop')
  b.close()
  expect(document.querySelectorAll('dialog').length).toBe(0)
})
