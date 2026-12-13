// A protected card that fails even in Tinkr's own look (docs/design/skins-3.1.0.md §3.2 steps
// 2–3): the plain look (theme and plugin stylesheets off while it waits; skins keep theirs), then a dialog
// of its own in the top layer; both end when it is answered. Also the protected list.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createBinder } from '../src/kit/model/bundle'
import type { Geometry } from '../src/kit/skin/conformance'
import { hostSkin } from '../src/kit/skin/host'
import { holdPlainLook, plainLookHeld } from '../src/kit/skin/plain'
import { SkinRegistry } from '../src/kit/skin/registry'
import { skinRegistry } from '../src/kit/skin/registry'
import '../src/kit/skin/targets'
import { stopTarget, stopVM, type StopVM } from '../src/kit/skin/targets/stop'
import { PROTECTED_TARGETS } from '../src/ui/protected'
import { installDom } from './dom'

let dom: ReturnType<typeof installDom>
beforeAll(() => void (dom = installDom()))
afterAll(() => dom.uninstall())

function sheet(attrs: Record<string, string>) {
  const el = document.createElement('style')
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  document.head.append(el)
  return el
}

const geometry = (hit: (x: number, y: number) => Element | null): Geometry => ({
  rect: () => ({ left: 10, top: 10, width: 30, height: 30 }),
  style: () => ({ display: 'block', visibility: 'visible', opacity: '1', transform: 'none', color: '', backgroundColor: '', fontSize: '13px' }),
  hit,
  viewport: () => ({ width: 800, height: 600 }),
})

/** Frames run when `flush` is called. */
function frames() {
  let queue: (() => void)[] = []
  return {
    frame: (fn: () => void) => {
      queue.push(fn)
      return () => void (queue = queue.filter((f) => f !== fn))
    },
    flush() {
      const now = queue
      queue = []
      for (const fn of now) fn()
    },
  }
}

describe('the plain look', () => {
  test('switches off the theme\'s and plugins\' sheets (not skins\', which only reach their own elements), counted, and puts them back as they were', () => {
    const theme = sheet({ id: 'tk-theme-css' })
    const plugin = sheet({ 'data-tk-plugin': 'neon', media: 'screen' })
    const skin = sheet({ 'data-tk-skin-css': 'tk-segmented orrery.ring' })
    const own = sheet({ 'data-tk-skin-css': 'tk-stop default' })
    const a = holdPlainLook()
    expect(a.whose.sort()).toEqual(['plugin neon', 'the theme'])
    expect([theme, plugin].map((s) => s.getAttribute('media'))).toEqual(['not all', 'not all'])
    expect(skin.hasAttribute('media')).toBe(false)
    expect(own.hasAttribute('media')).toBe(false)
    const b = holdPlainLook()
    a.release()
    a.release()
    expect(plainLookHeld()).toBe(true)
    expect(theme.getAttribute('media')).toBe('not all')
    b.release()
    expect(plainLookHeld()).toBe(false)
    expect(theme.hasAttribute('media')).toBe(false)
    expect(plugin.getAttribute('media')).toBe('screen')
    for (const s of [theme, plugin, skin, own]) s.remove()
  })

  test('hides plugins\' own elements while it lasts (unstyled, a strip grew over the chat in the app), and shows them again', () => {
    const slot = document.createElement('div')
    slot.setAttribute('data-tk-slot', 'usage')
    const layer = document.createElement('div')
    layer.setAttribute('data-tk-overlay', 'layer')
    document.body.append(slot, layer)
    const hiding = () => document.querySelector('style[data-tk-plain-look]')?.textContent ?? ''
    const a = holdPlainLook()
    expect(a.whose).toEqual(['plugin usage'])
    expect(hiding()).toContain('[data-tk-slot]')
    expect(hiding()).toContain('[data-tk-overlay]')
    expect(hiding()).toContain('display: none !important')
    const b = holdPlainLook()
    a.release()
    expect(document.querySelectorAll('style[data-tk-plain-look]').length).toBe(1)
    b.release()
    expect(document.querySelector('style[data-tk-plain-look]')).toBeNull()
    slot.remove()
    layer.remove()
  })
})

describe('a protected card hidden even in Tinkr\'s look', () => {
  function setup(hit: (x: number, y: number) => Element | null, offPage = false) {
    const logs: string[] = []
    const notices: string[] = []
    const registry = new SkinRegistry({ log: (p, l, m) => void logs.push(`${p}:${l}:${m}`), notify: (m) => void notices.push(m) })
    registry.addTarget(stopTarget)
    const f = frames()
    const abort = new AbortController()
    let stopped = 0
    const vm = stopVM({ hint: 'Stop (Esc)', quiet: false }, () => stopped++)
    const box = document.createElement('div')
    document.body.append(box)
    const host = hostSkin<StopVM>({ registry, target: 'tk-stop', vm: () => vm, binder: createBinder(), signal: abort.signal, geometry: geometry(hit), frame: f.frame, offPage, settleMs: 0 })
    box.append(host.el)
    return { host, logs, notices, f, abort, box, stopped: () => stopped }
  }

  test('goes plain first, then into a dialog of its own whose Stop works; both end when it goes', () => {
    const cover = document.createElement('div')
    // Everything in the page is covered; inside the dialog, the button is hit.
    const s = setup((_x, _y) => document.querySelector('dialog [data-tk-key="stop"]') ?? cover)
    const theme = sheet({ id: 'tk-theme-css' })
    s.f.flush() // first check: covered → plain look
    expect(plainLookHeld()).toBe(true)
    expect(s.notices[0]).toContain('plain')
    expect(document.querySelector('dialog')).toBeNull()
    s.f.flush() // checked again in the plain look: still covered → the dialog
    const dialog = document.querySelector('dialog')!
    expect(dialog).not.toBeNull()
    expect([...dialog.attributes].some((a) => a.name.startsWith('data-tk-guard-'))).toBe(true)
    expect(dialog.getAttribute('data-tk-skins')).toBe('off')
    const copy = dialog.querySelector('[data-tk-key="stop"]') as HTMLElement
    expect(copy.getAttribute('aria-label')).toBe('Stop')
    copy.click()
    expect(s.stopped()).toBe(0) // not before its own check
    s.f.flush()
    copy.click()
    expect(s.stopped()).toBe(1)
    ;(s.box.querySelector('[data-tk-key="stop"]') as HTMLElement).click()
    expect(s.stopped()).toBe(1) // the one in the page stays off
    s.abort.abort()
    expect(document.querySelector('dialog')).toBeNull()
    expect(plainLookHeld()).toBe(false)
    expect(theme.hasAttribute('media')).toBe(false)
    theme.remove()
    s.box.remove()
  })

  test('a preview or a check (offPage) never acts on the window, and its Stop never works', () => {
    const s = setup(() => document.body, true)
    s.f.flush()
    s.f.flush()
    expect(plainLookHeld()).toBe(false)
    expect(document.querySelector('dialog')).toBeNull()
    ;(s.box.querySelector('[data-tk-key="stop"]') as HTMLElement).click()
    expect(s.stopped()).toBe(0)
    expect(s.host.armed).toBe(false)
    expect(s.notices).toEqual([])
    s.abort.abort()
    s.box.remove()
  })

  test('a card not in the page (a closed panel kept alive) stays unarmed and changes nothing', () => {
    const s = setup(() => document.body)
    s.box.remove()
    s.f.flush()
    expect(plainLookHeld()).toBe(false)
    expect(document.querySelector('dialog')).toBeNull()
    expect(s.host.armed).toBe(false)
    s.abort.abort()
  })

  test('if the plain look is enough, there is no dialog and the Stop arms', () => {
    let plain = false
    const s = setup(() => (plain ? document.querySelector('[data-tk-key="stop"]') : document.body))
    s.f.flush()
    expect(plainLookHeld()).toBe(true)
    plain = true
    s.f.flush()
    expect(document.querySelector('dialog')).toBeNull()
    expect(s.host.armed).toBe(true)
    s.abort.abort()
    expect(plainLookHeld()).toBe(false)
    s.box.remove()
  })
})

test('every protected target\'s contract says so, and only those', () => {
  const protectedNow = skinRegistry.targetIds().filter((id) => skinRegistry.target(id)!.contract.protected)
  for (const id of protectedNow) expect(PROTECTED_TARGETS as readonly string[]).toContain(id)
  for (const id of PROTECTED_TARGETS) {
    const t = skinRegistry.target(id)
    if (t) expect(t.contract.protected).toBe(true) // the cards' targets arrive with step 5's views
  }
})
