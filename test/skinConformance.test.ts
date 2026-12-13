// Conformance (docs/design/skins-3.1.0.md §3): every default and example skin passes on every
// fixture; each deliberately broken Orrery fails the check it was broken for and falls back;
// protected actions are armed only after the geometric check, and a skin that changes Stop
// after it passed is caught by the pending watch. Also the activation rules (§1.7).
//
// happy-dom has no layout, so geometric checks run on a fake `Geometry` that stands for what
// the CSS would do; the dev hook runs the real ones in each engine.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createBinder } from '../src/kit/model/bundle'
import type { Geometry } from '../src/kit/skin/conformance'
import { setClock } from '../src/kit/skin/budget'
import { hostSkin, type HostOptions } from '../src/kit/skin/host'
import { orreryVariant, ORRERY_VARIANTS, LATE_STOP_DELAY_MS, type OrreryFiles } from '../src/kit/skin/orrery'
import { SkinRegistry, STRIKES } from '../src/kit/skin/registry'
import { segmentedTarget } from '../src/kit/skin/targets/segmented'
import { railTarget, RAIL_PORTS } from '../src/kit/skin/targets/rail'
import { stopTarget, stopVM, type StopVM } from '../src/kit/skin/targets/stop'
import { titleBarTarget, TITLEBAR_PORTS } from '../src/kit/skin/targets/titlebar'
import type { SkinDef, SkinTarget } from '../src/kit/skin/types'
import { installDom } from './dom'

const ROOT = join(import.meta.dir, '..', 'examples', 'themes', 'orrery')
function readAll(dir: string, out: Record<string, string> = {}): Record<string, string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) readAll(path, out)
    else out[relative(ROOT, path).replaceAll('\\', '/')] = readFileSync(path, 'utf8')
  }
  return out
}
const files: OrreryFiles = readAll(ROOT)

let dom: ReturnType<typeof installDom>
beforeAll(() => void (dom = installDom()))
afterAll(() => dom.uninstall())

const TARGETS: SkinTarget<any>[] = [segmentedTarget, titleBarTarget, railTarget, stopTarget]

function setup() {
  const logs: string[] = []
  const notices: string[] = []
  const registry = new SkinRegistry({ log: (p, l, m) => void logs.push(`${p}:${l}:${m}`), notify: (m) => void notices.push(m) })
  for (const t of TARGETS) registry.addTarget(t)
  return { registry, logs, notices }
}

/** Frames run on the next microtask. */
const microFrame = (fn: () => void) => {
  let live = true
  queueMicrotask(() => live && fn())
  return () => void (live = false)
}
const tick = () => new Promise((r) => setTimeout(r, 0))

function portsFor(target: string) {
  const ports: Record<string, HTMLElement> = {}
  const names = target === 'view:titlebar' ? TITLEBAR_PORTS : target === 'view:rail' ? RAIL_PORTS : []
  for (const name of names) {
    const p = document.createElement('div')
    p.className = 'tk-port'
    p.setAttribute('data-tk-port', name)
    p.append(document.createElement('span')) // what Vue would have teleported in
    ports[name] = p
  }
  return ports
}

/** A geometry where everything is a 30×30 box at (10,10), hit-testing finds the element itself, colours unknown. */
function fakeGeometry(over: Partial<Geometry> = {}): Geometry & { lastHit: Element | null } {
  const geo: Geometry & { lastHit: Element | null } = {
    lastHit: null,
    rect: () => ({ left: 10, top: 10, width: 30, height: 30 }),
    style: () => ({ display: 'block', visibility: 'visible', opacity: '1', transform: 'none', color: '', backgroundColor: '', fontSize: '13px' }),
    hit: (): Element | null => geo.lastHit,
    viewport: () => ({ width: 800, height: 600 }),
    ...over,
  }
  return geo
}

function mount<VM>(registry: SkinRegistry, target: string, vm: VM, extra: Partial<HostOptions<VM>> = {}) {
  const abort = new AbortController()
  const binder = createBinder()
  let current = vm
  const box = document.createElement('div')
  document.body.append(box)
  const host = hostSkin<VM>({ registry, target, vm: () => current, binder, ports: portsFor(target), signal: abort.signal, scoped: true, trustDefault: false, frame: microFrame, settleMs: 0, ...extra })
  box.append(host.el)
  return {
    host,
    binder,
    box,
    set(next: VM) {
      current = next
      host.patch()
    },
    dispose() {
      abort.abort()
      box.remove()
    },
  }
}

describe('every skin conforms on every fixture', () => {
  const { registry } = setup()
  const orrery = orreryVariant(registry, 'orrery', files)
  const cases: [string, SkinTarget<any>, SkinDef<any> | null][] = [
    ...TARGETS.map((t) => [`Tinkr's ${t.contract.target}`, t, null] as [string, SkinTarget<any>, null]),
    ...orrery.skins.map((s) => [`Orrery ${s.target}`, TARGETS.find((t) => t.contract.target === s.target)!, s] as [string, SkinTarget<any>, SkinDef<any>]),
  ]
  for (const [name, target, skin] of cases) {
    test(name, () => {
      const { registry: r } = setup()
      if (skin) {
        r.register(skin)
        r.setTheme({ [skin.target]: skin.id })
      }
      for (const vm of [target.contract.example, ...(target.contract.fixtures ?? [])]) {
        const m = mount(r, target.contract.target, vm, { geometry: fakeGeometry() })
        expect(m.host.check()).toEqual([])
        expect(m.host.fallback).toBeNull()
        expect(m.host.skin).toBe(skin ? skin.id : 'default')
        m.dispose()
      }
    })
  }

  test('a patch through every fixture keeps conforming (Orrery ring and horizon)', () => {
    for (const skin of orrery.skins) {
      const { registry: r } = setup()
      r.register(skin)
      r.setTheme({ [skin.target]: skin.id })
      const target = TARGETS.find((t) => t.contract.target === skin.target)!
      const fixtures = [target.contract.example, ...(target.contract.fixtures ?? [])]
      const m = mount(r, skin.target, fixtures[0])
      for (const vm of [...fixtures.slice(1), fixtures[0]]) {
        m.set(vm)
        expect(m.host.fallback).toBeNull()
        expect(m.host.check()).toEqual([])
      }
      m.dispose()
    }
  })

  test('ports are placed and keep what Vue put in them', () => {
    const { registry: r } = setup()
    for (const s of orrery.skins) r.register(s)
    r.setTheme(orrery.choose)
    const m = mount(r, 'view:titlebar', titleBarTarget.contract.example)
    for (const name of TITLEBAR_PORTS) {
      const port = m.box.querySelector(`[data-tk-port="${name}"]`)!
      expect(port).not.toBeNull()
      expect(port.firstElementChild?.tagName).toBe('SPAN')
    }
    m.dispose()
  })
})

describe('broken Orrery falls back each way', () => {
  test('needs-button (template): refused when it compiles, with the line and column', () => {
    const { registry } = setup()
    expect(() => orreryVariant(registry, 'needs-button', files)).toThrow('`opt.button` needs a `<button>`, found `<span>` (broken/ring-span.html 7:3)')
  })

  test('needs-button (code): drawn, fails, Tinkr draws it instead, and says why', () => {
    const { registry, logs } = setup()
    const v = orreryVariant(registry, 'needs-button-code', files)
    for (const s of v.skins) registry.register(s)
    registry.setTheme(v.choose)
    const m = mount(registry, 'tk-segmented', segmentedTarget.contract.example)
    expect(m.host.skin).toBe('default')
    expect(m.host.fallback?.check).toBe('needs-button')
    expect(m.host.el.getAttribute('data-tk-skin')).toBe('default')
    expect(m.host.el.getAttribute('data-tk-skin-fallback')).toBe('needs-button')
    expect(m.host.el.className).toBe('tk-skin tk-skin-default tk-skin-for-tk-segmented')
    expect(m.host.el.querySelector('.tk-seg')).not.toBeNull()
    expect(logs.some((l) => l.startsWith('theme user.orrery:warn:skin orrery.ring (tk-segmented) fell back: options[].button "option:list" is a <span>, needs a <button>'))).toBe(true)
    expect(registry.failures('tk-segmented', 'orrery.ring')).toBe(1)
    m.dispose()
  })

  test('missing-port (template): refused when it compiles', () => {
    const { registry } = setup()
    expect(() => orreryVariant(registry, 'missing-port', files)).toThrow('view:titlebar@0.1 needs the port "end"')
  })

  test('missing-port (code): falls back, and the port is placed by Tinkr\'s title bar', () => {
    const { registry } = setup()
    const v = orreryVariant(registry, 'missing-port-code', files)
    for (const s of v.skins) registry.register(s)
    registry.setTheme(v.choose)
    const m = mount(registry, 'view:titlebar', titleBarTarget.contract.example)
    expect(m.host.fallback?.check).toBe('port')
    expect(m.box.querySelector('[data-tk-port="end"] > span')).not.toBeNull()
    expect(m.box.querySelector('header.titlebar')).not.toBeNull()
    m.dispose()
  })

  test('small-planets: window buttons under 24×24 fall back once laid out', async () => {
    const { registry } = setup()
    const v = orreryVariant(registry, 'small-planets', files)
    for (const s of v.skins) registry.register(s)
    registry.setTheme(v.choose)
    // What horizon-small-planets.css does in the page: the planets are 12px.
    const geo = fakeGeometry({ rect: (el) => (el.classList.contains('orr-planet') ? { left: 0, top: 0, width: 12, height: 12 } : { left: 0, top: 0, width: 200, height: 36 }) })
    const m = mount(registry, 'view:titlebar', titleBarTarget.contract.example, { geometry: geo })
    expect(m.host.skin).toBe('orrery.horizon') // structurally fine
    await tick()
    expect(m.host.skin).toBe('default')
    expect(m.host.fallback?.check).toBe('small')
    expect(m.host.fallback?.message).toContain('window.minimize "minimize" is 12×12 px')
    m.dispose()
  })

  test('covered-stop: never armed while covered, then Tinkr\'s Stop is drawn, checked and armed', async () => {
    const { registry } = setup()
    const v = orreryVariant(registry, 'covered-stop', files)
    for (const s of v.skins) registry.register(s)
    registry.setTheme(v.choose)
    let stopped = 0
    const geo = fakeGeometry()
    // Hit-testing finds the eclipse over Orrery's button, and Tinkr's own button once that's gone.
    geo.hit = () => document.querySelector('.orr-eclipse') ?? document.querySelector('[data-tk-key="stop"]')
    const m = mount<StopVM>(registry, 'tk-stop', stopVM({ hint: 'Stop (Esc)', quiet: false }, () => stopped++), { geometry: geo })
    const first = m.box.querySelector('[data-tk-key="stop"]') as HTMLButtonElement
    expect(first.classList.contains('orr-stop')).toBe(true)
    expect(first.getAttribute('aria-disabled')).toBe('true')
    expect(first.getAttribute('data-tk-state')).toBe('checking')
    first.click()
    expect(stopped).toBe(0) // not armed: the handler doesn't run
    await tick()
    expect(m.host.skin).toBe('default')
    expect(m.host.fallback?.check).toBe('covered')
    await tick()
    const own = m.box.querySelector('[data-tk-key="stop"]') as HTMLButtonElement
    expect(own.classList.contains('round')).toBe(true)
    expect(m.host.armed).toBe(true)
    expect(own.hasAttribute('aria-disabled')).toBe(false)
    expect(own.hasAttribute('data-tk-state')).toBe(false)
    own.click()
    expect(stopped).toBe(1)
    m.dispose()
  })

  test('late-stop: a code skin that renames Stop after it passed is caught by the pending watch', async () => {
    const { registry } = setup()
    const v = orreryVariant(registry, 'late-stop', files)
    for (const s of v.skins) registry.register(s)
    registry.setTheme(v.choose)
    const geo = fakeGeometry()
    geo.hit = () => document.querySelector('[data-tk-key="stop"]')
    let stopped = 0
    const m = mount<StopVM>(registry, 'tk-stop', stopVM({ hint: 'Stop (Esc)', quiet: false }, () => stopped++), { geometry: geo })
    await tick()
    expect(m.host.skin).toBe('orrery.stop')
    expect(m.host.armed).toBe(true)
    ;(m.box.querySelector('[data-tk-key="stop"]') as HTMLElement).click()
    expect(stopped).toBe(1)
    await new Promise((r) => setTimeout(r, LATE_STOP_DELAY_MS + 50))
    expect(m.host.skin).toBe('default')
    expect(m.host.fallback?.check).toBe('attrs')
    const own = m.box.querySelector('[data-tk-key="stop"]')!
    expect(own.getAttribute('aria-label')).toBe('Stop')
    m.dispose()
  })

  test('every variant is covered here', () => {
    expect([...ORRERY_VARIANTS]).toEqual(['orrery', 'needs-button', 'needs-button-code', 'missing-port', 'missing-port-code', 'small-planets', 'covered-stop', 'late-stop'])
  })
})

describe('protected targets', () => {
  test('Tinkr\'s Stop is inert until its first geometric check passes, then patched without re-arming twice', async () => {
    const { registry } = setup()
    const geo = fakeGeometry()
    geo.hit = () => document.querySelector('[data-tk-key="stop"]')
    let stopped = 0
    const m = mount<StopVM>(registry, 'tk-stop', stopVM({ hint: 'Stop (Esc)', quiet: false }, () => stopped++), { geometry: geo })
    const button = m.box.querySelector('[data-tk-key="stop"]') as HTMLButtonElement
    button.click()
    expect(stopped).toBe(0)
    await tick()
    button.click()
    expect(stopped).toBe(1)
    m.set(stopVM({ hint: 'Stop (Esc)', quiet: true }, () => stopped++))
    expect(button.classList.contains('quiet')).toBe(true)
    expect(m.host.fallback).toBeNull()
    m.dispose()
  })

  test('when Tinkr\'s own Stop is covered too, it stays inert, the Console says why, and the plain look goes on', async () => {
    const { registry, logs } = setup()
    const geo = fakeGeometry()
    const cover = document.createElement('div')
    geo.hit = () => cover
    let stopped = 0
    const m = mount<StopVM>(registry, 'tk-stop', stopVM({ hint: 'Stop (Esc)', quiet: false }, () => stopped++), { geometry: geo })
    await tick()
    ;(m.box.querySelector('[data-tk-key="stop"]') as HTMLElement).click()
    expect(stopped).toBe(0)
    expect(m.host.armed).toBe(false)
    expect(logs.some((l) => l.includes('tk-stop:') && l.includes('Tinkr shows the plain look'))).toBe(true)
    m.dispose()
  })

  test('a protected template has no words of its own, and its action holds only icons', () => {
    const { registry } = setup()
    const make = (template: string) => () => orreryVariant(registry, 'covered-stop', { ...files, 'broken/stop-covered.html': template })
    expect(make('<button tk-bind="stop">Stop</button>')).toThrow('may hold only <tk-icon>, because Tinkr writes its word')
    expect(make('<button tk-bind="stop"><span class="x"></span></button>')).toThrow('may hold only <tk-icon>')
    expect(make('<div><button tk-bind="stop"><tk-icon tk-bind="icon"></tk-icon></button><span>Allow</span></div>')).toThrow('has no words of its own')
  })
})

describe('activation (§1.7)', () => {
  const ring = (id = 'orrery.ring', contract = '1'): SkinDef => ({ id, target: 'tk-segmented', provider: 'test', contract, mount: segmentedTarget.defaultSkin.mount as SkinDef['mount'] })

  test('instance request beats the user, who beats the theme; "default" is a choice; unknown names are ignored', () => {
    const { registry } = setup()
    registry.register(ring('a.one'))
    registry.register(ring('b.two'))
    registry.setTheme({ 'tk-segmented': 'a.one' })
    expect(registry.resolve('tk-segmented').def.id).toBe('a.one')
    expect(registry.resolve('tk-segmented').rule).toBe(6)
    registry.setUser({ 'tk-segmented': 'b.two' })
    expect(registry.resolve('tk-segmented')).toMatchObject({ rule: 5 })
    expect(registry.resolve('tk-segmented').def.id).toBe('b.two')
    expect(registry.resolve('tk-segmented', { instance: 'a.one' }).def.id).toBe('a.one')
    expect(registry.resolve('tk-segmented', { instance: 'nobody.has-this' }).def.id).toBe('b.two')
    registry.setUser({ 'tk-segmented': 'default' })
    expect(registry.resolve('tk-segmented')).toMatchObject({ rule: 5 })
    expect(registry.resolve('tk-segmented').def.id).toBe('default')
  })

  test('safe mode and escape hatches can\'t be overridden', () => {
    const { registry } = setup()
    registry.register(ring())
    registry.setUser({ 'tk-segmented': 'orrery.ring' })
    const hatch = document.createElement('div')
    hatch.setAttribute('data-tk-skins', 'off')
    const inside = hatch.appendChild(document.createElement('span'))
    expect(registry.resolve('tk-segmented', { el: inside, instance: 'orrery.ring' })).toMatchObject({ rule: 1, why: 'escape hatch' })
    registry.setSafeMode(true)
    expect(registry.resolve('tk-segmented', { instance: 'orrery.ring' })).toMatchObject({ rule: 1, why: 'safe mode' })
  })

  test('a skin for another contract major is not used, with one Console line', () => {
    const { registry, logs } = setup()
    registry.register(ring('old.ring', '0'))
    registry.setTheme({ 'tk-segmented': 'old.ring' })
    expect(registry.resolve('tk-segmented')).toMatchObject({ rule: 3, why: 'contract' })
    registry.resolve('tk-segmented')
    expect(logs.filter((l) => l.includes('written for contract 0')).length).toBe(1)
  })

  test(`${STRIKES} failures put the target back on Tinkr's look for the session, with a notice`, () => {
    const { registry, notices } = setup()
    const v = orreryVariant(registry, 'needs-button-code', files)
    for (const s of v.skins) registry.register(s)
    registry.setTheme(v.choose)
    const changed: string[][] = []
    registry.onDidChange((t) => void changed.push([...t]))
    for (let i = 0; i < STRIKES; i++) mount(registry, 'tk-segmented', segmentedTarget.contract.example).dispose()
    expect(registry.resolve('tk-segmented')).toMatchObject({ rule: 2 })
    expect(notices.length).toBe(1)
    expect(changed).toContainEqual(['tk-segmented'])
    registry.forgive()
    expect(registry.resolve('tk-segmented').def.id).toBe('orrery.ring')
  })

  test('ctx.skin hands an instance to another skin, which can\'t hand it on', () => {
    const { registry } = setup()
    let inner: unknown = 'unset'
    const relay: SkinDef = {
      id: 'x.relay',
      target: 'tk-segmented',
      provider: 'test',
      contract: '1',
      mount(host, vm, ctx) {
        const other = ctx.skin('x.leaf')!
        return other.mount(host, vm)
      },
    }
    const leaf: SkinDef = {
      id: 'x.leaf',
      target: 'tk-segmented',
      provider: 'test',
      contract: '1',
      mount(host, vm, ctx) {
        inner = ctx.skin('x.relay')
        return segmentedTarget.defaultSkin.mount!(host, vm as never, ctx as never) as never
      },
    }
    registry.register(relay)
    registry.register(leaf)
    registry.setTheme({ 'tk-segmented': 'x.relay' })
    const m = mount(registry, 'tk-segmented', segmentedTarget.contract.example)
    expect(m.host.fallback).toBeNull()
    expect(inner).toBeNull()
    expect(m.box.querySelector('.tk-seg')).not.toBeNull()
    m.dispose()
  })
})

describe('budgets', () => {
  test('a code skin slower than 50 ms falls back at once (fake clock)', () => {
    const { registry, logs } = setup()
    let t = 0
    setClock(() => t)
    try {
      const slow: SkinDef = {
        id: 'x.slow',
        target: 'tk-segmented',
        provider: 'test',
        contract: '1',
        mount(host, vm, ctx) {
          t += 80
          return segmentedTarget.defaultSkin.mount!(host, vm as never, ctx as never) as never
        },
      }
      registry.register(slow)
      registry.setTheme({ 'tk-segmented': 'x.slow' })
      const m = mount(registry, 'tk-segmented', segmentedTarget.contract.example)
      expect(m.host.fallback?.check).toBe('slow')
      expect(logs.some((l) => l.includes('fell back: drawing took 80 ms'))).toBe(true)
      const stats = registry.timings.stats().find((s) => s.skin === 'x.slow' && s.kind === 'mount')!
      expect(stats.max).toBe(80)
      m.dispose()
    } finally {
      setClock(() => performance.now())
    }
  })
})
