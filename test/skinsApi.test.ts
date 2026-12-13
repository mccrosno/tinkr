// api.skins (docs/design/skins-3.1.0.md §8.1): what a plugin may register and with which
// permission, `use`, `list`, `targets`, `check`; colour-only skins on a control; contract-less
// targets (reply cards) through resolveOpen; and a theme's own skins (theme/skins.ts).

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Permission, Skin } from '../src/plugins/api'
import { createBinder } from '../src/kit/model/bundle'
import { checkSkinDef, createSkinsApi, listSkins, listTargets, shapeSchema, toSkinDef } from '../src/kit/skin/api'
import { hostSkin } from '../src/kit/skin/host'
import { SkinRegistry } from '../src/kit/skin/registry'
import { segmentedTarget } from '../src/kit/skin/targets/segmented'
import { stopTarget } from '../src/kit/skin/targets/stop'
import { titleBarTarget } from '../src/kit/skin/targets/titlebar'
import type { SkinTarget } from '../src/kit/skin/types'
import { readSkinFiles, themeSkins } from '../src/theme/skins'
import { readRemote } from '../src/theme/remote'
import { installDom } from './dom'

let dom: ReturnType<typeof installDom>
beforeAll(() => void (dom = installDom()))
afterAll(() => dom.uninstall())

const ORRERY = join(import.meta.dir, '..', 'examples', 'themes', 'orrery')
const ring = readFileSync(join(ORRERY, 'ring.html'), 'utf8')
const RING_SPAN = readFileSync(join(ORRERY, 'broken', 'ring-span.html'), 'utf8')

function setup(permissions: Permission[] = []) {
  const registry = new SkinRegistry({ log: () => {}, notify: () => {} })
  for (const t of [segmentedTarget, titleBarTarget, stopTarget] as SkinTarget<unknown>[]) registry.addTarget(t)
  const chosen: [string, string][] = []
  const logs: string[] = []
  const undo: (() => void)[] = []
  const api = createSkinsApi({
    plugin: 'demo',
    registry,
    has: (p) => permissions.includes(p),
    register: (make) => {
      const made = make()
      undo.push(() => made.dispose())
      return made
    },
    listen: (subscribe) => ({ dispose: subscribe() }),
    choose: (target, id) => void chosen.push([target, id]),
    log: (_level, m) => void logs.push(m),
  })
  return { registry, api, chosen, logs, undo }
}

const codeSkin = (target = 'tk-segmented'): Skin => ({
  target,
  name: 'plain',
  contract: '1',
  mount(host, vm, ctx) {
    const base = ctx.base!.mount(host, vm)
    return base
  },
  base: true,
})

describe('register', () => {
  test('a template needs no permission; it is offered as "<plugin>.<name>" and compiled now', () => {
    const { registry, api } = setup()
    api.register({ target: 'tk-segmented', name: 'ring', contract: '1', template: ring, base: true })
    expect(registry.skinIds('tk-segmented')).toEqual(['demo.ring'])
    expect(registry.skin('tk-segmented', 'demo.ring')!.provider).toBe('plugin demo')
  })

  test('a template mistake is refused with its line and column', () => {
    const { api } = setup()
    expect(() => api.register({ target: 'tk-segmented', name: 'bad', contract: '1', template: RING_SPAN })).toThrow(/ring-span|bad \(tk-segmented\) \d+:\d+/)
  })

  test('code needs "skins", and "skins:prompts" for protected targets', () => {
    expect(() => setup().api.register(codeSkin())).toThrow(/needs "skins"/)
    expect(() => setup(['skins']).api.register(codeSkin())).not.toThrow()
    const stop: Skin = { target: 'tk-stop', name: 'red', contract: '1', mount: (host, vm, ctx) => ctx.skin('x')!.mount(host, vm) }
    expect(() => setup(['skins']).api.register(stop)).toThrow(/skins:prompts/)
    expect(() => setup(['skins', 'skins:prompts']).api.register(stop)).not.toThrow()
  })

  test('mistakes in the description are refused, saying what', () => {
    const { api } = setup(['skins'])
    expect(() => api.register({ target: 'tk-segmented', name: 'Ring' } as Skin)).toThrow(/can't name a skin/)
    expect(() => api.register({ target: 'tk-nope', name: 'x', colors: { accent: 'red' } })).toThrow(/no skin target "tk-nope"/)
    expect(() => api.register({ target: 'tk-segmented', name: 'x', template: ring, colors: { accent: 'red' } })).toThrow(/exactly one/)
    expect(() => api.register({ target: 'tk-segmented', name: 'x', template: ring })).toThrow(/contract/)
    expect(() => api.register({ target: 'tk-segmented', name: 'x', colors: { glow: 'red' } as never })).toThrow(/"glow" isn't a color/)
    expect(() => api.register({ target: 'card:*', name: 'x', contract: '1', template: ring })).toThrow(/colours only/)
    expect(() => api.register({ ...codeSkin('tk-stop'), base: true })).toThrow(/base/)
    expect(() => api.register({ target: 'tk-segmented', name: 'x', colors: { accent: 'red' }, css: '.a { background: url(https://evil.example/x.png) }' })).toThrow(/evil\.example/)
  })

  test('disposing takes the skin back', () => {
    const { registry, api } = setup()
    const d = api.register({ target: 'card:*', name: 'blood', colors: { accent: '#900' } })
    expect(registry.allSkins().map((s) => s.id)).toEqual(['demo.blood'])
    d.dispose()
    expect(registry.allSkins()).toEqual([])
  })
})

describe('use, list, targets, check', () => {
  test('use needs "skins", only takes offered skins, and goes through the user\'s choice', () => {
    const plain = setup()
    plain.api.register({ target: 'tk-segmented', name: 'tint', colors: { accent: '#0a0' } })
    expect(() => plain.api.use('tk-segmented', 'demo.tint')).toThrow(/needs "skins"/)
    const { api, chosen, logs } = setup(['skins'])
    api.register({ target: 'tk-segmented', name: 'tint', colors: { accent: '#0a0' } })
    expect(() => api.use('tk-segmented', 'demo.nope')).toThrow(/no skin "demo.nope"/)
    expect(() => api.use('tk-nope', 'default')).toThrow(/no skin target/)
    api.use('tk-segmented', 'demo.tint')
    api.use('tk-segmented', 'default')
    expect(chosen).toEqual([['tk-segmented', 'demo.tint'], ['tk-segmented', 'default']])
    expect(logs[0]).toContain('tk-segmented is drawn with demo.tint')
  })

  test('list says who offers each skin, what kind, and which draws now', () => {
    const { registry, api } = setup()
    api.register({ target: 'tk-segmented', name: 'tint', colors: { accent: '#0a0' } })
    api.register({ target: 'card:*', name: 'blood', colors: { accent: '#900' } })
    registry.setUser({ 'tk-segmented': 'demo.tint', 'card:*': 'demo.blood' })
    const seg = listSkins(registry).filter((s) => s.target === 'tk-segmented')
    expect(seg).toEqual([
      { id: 'default', target: 'tk-segmented', provider: 'tinkr', kind: 'code', active: false },
      { id: 'demo.tint', target: 'tk-segmented', provider: 'plugin demo', kind: 'colors', active: true },
    ])
    expect(listSkins(registry).find((s) => s.target === 'card:*')).toEqual({ id: 'demo.blood', target: 'card:*', provider: 'plugin demo', kind: 'colors', active: true })
    expect(listSkins(registry).find((s) => s.target === 'tk-stop' && s.id === 'default')!.kind).toBe('template')
  })

  test('targets describe each contract as JSON Schema', () => {
    const { registry } = setup()
    const byId = Object.fromEntries(listTargets(registry).map((t) => [t.target, t]))
    expect(byId['tk-segmented']!.experimental).toBe(false)
    expect(byId['view:titlebar']!.experimental).toBe(true)
    expect(byId['tk-stop']!.protected).toBe(true)
    expect(byId['view:titlebar']!.ports).toContain('actions')
    const vm = byId['tk-segmented']!.vm as { type: string; properties: Record<string, { type?: string; items?: unknown }> }
    expect(vm.type).toBe('object')
    expect(vm.properties.options!.type).toBe('array')
    expect(shapeSchema({ kind: 'enum', values: ['s', 'm'], nullable: true })).toEqual({ enum: ['s', 'm', null] })
  })

  test('check runs every fixture off the page: a good skin passes, a broken one says why', async () => {
    const { registry, api } = setup(['skins'])
    api.register({ target: 'tk-segmented', name: 'ring', contract: '1', template: ring, base: true })
    expect(await api.check('demo.ring')).toEqual([])
    // A code skin that draws the options as spans: a button is needed.
    api.register({
      target: 'tk-segmented', name: 'spans', contract: '1',
      mount(host, vm, ctx) {
        const root = ctx.h('div')
        ctx.bind(root, (vm as { root: unknown }).root)
        for (const o of (vm as { options: { button: unknown }[] }).options) {
          const span = ctx.h('span')
          ctx.bind(span, o.button)
          root.append(span)
        }
        host.append(root)
        return { el: root, update() {} }
      },
    })
    const problems = await api.check('demo.spans')
    expect(problems.length).toBeGreaterThan(0)
    expect(problems[0]!.check).toBe('needs-button')
    expect(registry.failures('tk-segmented', 'demo.spans')).toBe(0) // checking counts no strike
    await expect(api.check('demo.nope')).rejects.toThrow(/no skin "demo.nope"/)
  })
})

describe('colour-only skins', () => {
  test('a control drawn with one keeps Tinkr\'s markup under the skin\'s variables', () => {
    const { registry } = setup()
    const def = toSkinDef({ target: 'tk-segmented', name: 'tint', colors: { accent: '#00aa00' }, font: 'Georgia, serif', scheme: 'light' }, { plugin: 'demo', registry, has: () => false })
    registry.register(def)
    registry.setUser({ 'tk-segmented': 'demo.tint' })
    const abort = new AbortController()
    const host = hostSkin({ registry, target: 'tk-segmented', vm: () => segmentedTarget.contract.example, binder: createBinder(), signal: abort.signal, trustDefault: false, frame: () => () => {} })
    expect(host.skin).toBe('demo.tint')
    expect(host.fallback).toBeNull()
    expect(host.el.getAttribute('data-tk-skin')).toBe('demo.tint')
    expect(host.el.style.getPropertyValue('--tk-accent')).toBe('#00aa00')
    expect(host.el.style.getPropertyValue('color-scheme')).toBe('light')
    expect(host.el.querySelector('.tk-seg')).not.toBeNull()
    expect(checkSkinDef(registry, def)).toEqual([])
    abort.abort()
  })

  test('reply cards: the most specific target first, a short name, and rule 1 drops it', () => {
    const { registry } = setup()
    registry.register({ id: 'demo.blood', target: 'card:*', provider: 'plugin demo', colors: { accent: '#900' } })
    registry.register({ id: 'demo.ink', target: 'card:chart', provider: 'plugin demo', colors: { accent: '#009' } })
    const short = (d: { id: string }, n: string) => d.id === n || d.id.endsWith(`.${n}`)
    expect(registry.resolveOpen(['card:chart', 'card:*'], { instance: 'blood' }, short)?.id).toBe('demo.blood')
    expect(registry.resolveOpen(['card:chart', 'card:*'])).toBeNull()
    registry.setTheme({ 'card:*': 'demo.blood', 'card:chart': 'demo.ink' })
    expect(registry.resolveOpen(['card:chart', 'card:*'])?.id).toBe('demo.ink')
    expect(registry.resolveOpen(['card:table', 'card:*'])?.id).toBe('demo.blood')
    registry.setUser({ 'card:*': 'default' })
    expect(registry.resolveOpen(['card:table', 'card:*'])).toBeNull()
    registry.setUser({})
    const box = document.createElement('div')
    box.setAttribute('data-tk-skins', 'off')
    const inside = document.createElement('div')
    box.append(inside)
    expect(registry.resolveOpen(['card:*'], { el: inside })).toBeNull()
    registry.setSafeMode(true)
    expect(registry.resolveOpen(['card:*'], { instance: 'blood' }, short)).toBeNull()
  })
})

describe('labels', () => {
  test('a skin can have a display name; list() gives it, and a bad one is refused', () => {
    const { api, registry } = setup()
    api.register({ target: 'tk-segmented', name: 'tint', label: '  Pact  ', colors: { accent: '#d4af5a' } })
    api.register({ target: 'tk-segmented', name: 'bare', colors: { accent: '#00aa00' } })
    expect(registry.skin('tk-segmented', 'demo.tint')?.label).toBe('Pact')
    const listed = api.list().filter((s) => s.target === 'tk-segmented')
    expect(listed.find((s) => s.id === 'demo.tint')?.label).toBe('Pact')
    expect(listed.find((s) => s.id === 'demo.bare')?.label).toBeUndefined()
    expect(() => api.register({ target: 'tk-segmented', name: 'long', label: 'x'.repeat(41), colors: { accent: '#fff' } })).toThrow(/label/)
    expect(() => api.register({ target: 'tk-segmented', name: 'empty', label: ' ', colors: { accent: '#fff' } })).toThrow(/label/)
    expect(() => api.register({ target: 'tk-segmented', name: 'num', label: 7 as never, colors: { accent: '#fff' } })).toThrow(/label/)
  })

  test("a theme's own skins are named after the theme unless they name themselves", () => {
    const { registry } = setup()
    const none = readRemote(undefined).hosts
    const out = themeSkins('user.orrery', {
      'tk-segmented': { contract: '1', template: ring, base: true },
      'card:*': { colors: { accent: '#d9a441' }, label: 'Brass cards' },
    }, { registry, hosts: none, url: (css) => css, problem: () => {}, name: 'Orrery' })
    expect(out.defs.map((d) => d.label)).toEqual(['Orrery', 'Brass cards'])
  })
})

describe('a theme\'s skins', () => {
  const none = readRemote(undefined).hosts

  test('ids, inline skins and colour skins; a bad entry is dropped with a line, the rest kept', () => {
    const { registry } = setup()
    const problems: string[] = []
    const out = themeSkins('user.orrery', {
      'tk-segmented': { contract: '1', template: ring, base: true },
      'view:titlebar': 'orrery.horizon',
      'card:*': { colors: { accent: '#d9a441' } },
      'tk-stop': { contract: '1', template: '<span>' },
      'tk-nope': 'x',
    }, { registry, hosts: none, url: (css) => css, problem: (m) => void problems.push(m) })
    expect(out.choices).toEqual({ 'tk-segmented': 'user.orrery.tk-segmented', 'view:titlebar': 'orrery.horizon', 'card:*': 'user.orrery.card-all' })
    expect(out.defs.map((d) => [d.id, d.provider])).toEqual([['user.orrery.tk-segmented', 'theme user.orrery'], ['user.orrery.card-all', 'theme user.orrery']])
    expect(problems).toHaveLength(2)
    expect(problems[0]).toMatch(/tk-stop/)
    expect(problems[1]).toMatch(/no skin target "tk-nope"/)
  })

  test('skin CSS follows the theme\'s "remote" list, and its own files get their URLs', () => {
    const { registry } = setup()
    const problems: string[] = []
    const css = '.tk-seg { background: url("./stars.png"); font-family: x; } @font-face { font-family: x; src: url(https://fonts.gstatic.com/a.woff2) }'
    const refused = themeSkins('user.o', { 'tk-segmented': { colors: { accent: '#fff' }, css } }, { registry, hosts: none, url: (c) => c, problem: (m) => void problems.push(m) })
    expect(refused.defs).toEqual([])
    expect(problems[0]).toMatch(/fonts\.gstatic\.com/)
    const allowed = themeSkins('user.o', { 'tk-segmented': { colors: { accent: '#fff' }, css } }, {
      registry, hosts: readRemote(['fonts.gstatic.com']).hosts, url: (c) => c.replace('./stars.png', 'tinkr-plugin://o/stars.png'), problem: () => {},
    })
    expect(allowed.defs[0]!.scopedCss).toContain('tinkr-plugin://o/stars.png')
    expect(allowed.defs[0]!.scopedCss).toContain('.tk-skin-user-o-tk-segmented')
  })

  test('theme files read templateFile and cssFile; the Orrery theme file loads', async () => {
    const theme = JSON.parse(readFileSync(join(ORRERY, 'orrery.json'), 'utf8'))
    const skins = await readSkinFiles(theme.skins, async (path) => readFileSync(join(ORRERY, '..', path), 'utf8'))
    const seg = skins!['tk-segmented'] as { template: string; css: string }
    expect(seg.template).toBe(ring)
    expect(seg.css).toContain('.orr-ring')
    const { registry } = setup()
    const problems: string[] = []
    const out = themeSkins('orrery.orrery', skins, { registry, hosts: none, url: (c) => c, problem: (m) => void problems.push(m) })
    expect(problems).toEqual([])
    expect(Object.keys(out.choices).sort()).toEqual(['tk-segmented', 'view:titlebar'])
  })
})
