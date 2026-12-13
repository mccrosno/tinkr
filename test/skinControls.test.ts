// The controls drawn through skins besides segmented: tk-tabs, tk-switch, tk-chip and
// tk-section. Every fixture of each contract passes the structural checks with Tinkr's own
// skin and keeps passing as the view-model patches from one fixture to the next, and a
// template skin compiles against each contract.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createBinder } from '../src/kit/model/bundle'
import { hostSkin } from '../src/kit/skin/host'
import { SkinRegistry } from '../src/kit/skin/registry'
import { chipTarget } from '../src/kit/skin/targets/chip'
import { dockTabTarget } from '../src/kit/skin/targets/dockTab'
import { iconButtonTarget } from '../src/kit/skin/targets/iconButton'
import { sectionTarget } from '../src/kit/skin/targets/section'
import { switchTarget } from '../src/kit/skin/targets/switch'
import { tabsTarget } from '../src/kit/skin/targets/tabs'
import { compileTemplate } from '../src/kit/skin/template/compile'
import type { SkinTarget } from '../src/kit/skin/types'
import { installDom } from './dom'

let dom: ReturnType<typeof installDom>
beforeAll(() => void (dom = installDom()))
afterAll(() => dom.uninstall())

const TARGETS: SkinTarget<any>[] = [tabsTarget, switchTarget, chipTarget, sectionTarget, iconButtonTarget, dockTabTarget]

function mount(target: SkinTarget<any>, vm: unknown) {
  const registry = new SkinRegistry({ log() {}, notify() {} })
  registry.addTarget(target)
  const abort = new AbortController()
  const ports: Record<string, HTMLElement> = {}
  for (const name of target.contract.ports ?? []) ports[name] = document.createElement('div')
  let current = vm
  const box = document.createElement('div')
  document.body.append(box)
  const host = hostSkin<any>({ registry, target: target.contract.target, vm: () => current, binder: createBinder(), ports, signal: abort.signal, trustDefault: false, frame: (fn) => (queueMicrotask(fn), () => {}) })
  box.append(host.el)
  return {
    host,
    box,
    set(next: unknown) {
      current = next
      host.patch()
    },
    dispose() {
      abort.abort()
      box.remove()
    },
  }
}

describe("Tinkr's skins conform on every fixture", () => {
  for (const target of TARGETS) {
    const name = target.contract.target
    const fixtures = [target.contract.example, ...(target.contract.fixtures ?? [])]
    test(`${name}@${target.contract.version}: each fixture on its own`, () => {
      for (const vm of fixtures) {
        const m = mount(target, vm)
        expect(m.host.check()).toEqual([])
        expect(m.host.fallback).toBeNull()
        expect(m.host.skin).toBe('default')
        m.dispose()
      }
    })
    test(`${name}@${target.contract.version}: patching through every fixture keeps conforming`, () => {
      const m = mount(target, fixtures[0])
      for (const vm of [...fixtures.slice(1), fixtures[0]]) {
        m.set(vm)
        expect(m.host.check()).toEqual([])
      }
      m.dispose()
    })
    test(`${name}: has fixtures for the edge cases and an example`, () => {
      expect(target.contract.fixtures!.length).toBeGreaterThanOrEqual(5)
      expect(target.defaultSkin.target).toBe(name)
      expect(target.defaultSkin.contract).toBe(target.contract.version)
    })
  }

  test('tk-tabs: patching one tab keeps the others\' elements', () => {
    const fixtures = tabsTarget.contract.fixtures!
    const m = mount(tabsTarget, tabsTarget.contract.example)
    const before = [...m.box.querySelectorAll('button')]
    m.set(tabsTarget.contract.example)
    expect([...m.box.querySelectorAll('button')]).toEqual(before)
    m.set(fixtures[0])
    expect(m.box.querySelectorAll('button').length).toBe(0)
    m.dispose()
  })

  test('tk-section: the ports are placed once and keep what the consumer put in them', () => {
    const m = mount(sectionTarget, sectionTarget.contract.example)
    const body = m.box.querySelector<HTMLElement>('.tk-section-body')!
    const mine = document.createElement('p')
    body.append(mine)
    for (const vm of sectionTarget.contract.fixtures!) m.set(vm)
    expect(m.box.querySelector('.tk-section-body')).toBe(body)
    expect(mine.parentElement).toBe(body)
    m.dispose()
  })
})

describe('a template skin compiles against each contract', () => {
  const templates: Record<string, string> = {
    'tk-tabs': '<div tk-bind="root"><button tk-for="tab in tabs" tk-bind="tab.button">{{ tab.label }}</button></div>',
    'tk-switch': '<span tk-bind="root"><button tk-bind="track"></button><span tk-if="label" tk-bind="label.bundle">{{ label.text }}</span></span>',
    'tk-chip': '<span tk-bind="root"><button tk-if="press" tk-bind="press.button">{{ label }}</button><span tk-if="plain" tk-bind="plain.body">{{ label }}</span><button tk-if="remove" tk-bind="remove.button">x</button></span>',
    'tk-icon-button': '<button tk-bind="button"><tk-icon tk-if="icon" tk-bind="icon"></tk-icon></button>',
    'tk-dock-tab': '<div tk-bind="tab"><span>{{ title }}</span><button tk-bind="close"></button></div>',
    'tk-section': '<div tk-bind="root"><div tk-bind="heading"><span tk-bind="title.bundle">{{ title.text }}</span><button tk-if="toggle" tk-bind="toggle.button"></button></div><tk-port name="actions"></tk-port><div tk-bind="body"><tk-port name="body"></tk-port></div></div>',
  }
  for (const target of TARGETS) {
    test(target.contract.target, () => {
      expect(() => compileTemplate(templates[target.contract.target]!, target.contract, { file: 'test.html', contract: target.contract.version })).not.toThrow()
    })
  }

  test('a template that leaves out a required bundle is refused', () => {
    expect(() => compileTemplate('<div tk-bind="root"></div>', tabsTarget.contract, { file: 't.html' })).toThrow()
    expect(() => compileTemplate('<span tk-bind="root"><span tk-bind="track"></span></span>', switchTarget.contract, { file: 't.html' })).toThrow('needs a `<button>`')
  })
})

describe('tk-icon-button and tk-dock-tab as kit components', () => {
  test('tk-icon-button draws the button IconButton.vue draws, and click fires once (never when disabled)', async () => {
    const { Kit } = await import('../src/kit/runtime')
    const { iconButton } = await import('../src/kit/components/iconButton')
    const kit = new Kit({ log() {}, explain: () => '' })
    kit.register('tk', true, iconButton)
    const seen: unknown[] = []
    const h = kit.create('tk-icon-button', { icon: 'M12 5v14M5 12h14', label: 'New', pressed: false, haspopup: 'menu', showLabel: 'always', size: 16, onClick: (v: unknown) => seen.push(v) }, 'me')
    const b = h.el.querySelector('button.tk-icon-button')!
    expect(b.getAttribute('aria-label')).toBe('New')
    expect(b.getAttribute('title')).toBe('New')
    expect(b.getAttribute('aria-pressed')).toBe('false')
    expect(b.getAttribute('aria-haspopup')).toBe('menu')
    expect(b.hasAttribute('aria-expanded')).toBe(false)
    expect(b.getAttribute('data-tk-label')).toBe('')
    expect(b.querySelector('svg.tk-icon')!.getAttribute('width')).toBe('16')
    ;(b as HTMLButtonElement).click()
    expect(seen).toEqual([null])
    h.update({ disabled: true, icon: undefined })
    expect(b.hasAttribute('disabled')).toBe(true)
    expect(b.querySelector('svg')).toBeNull()
    expect(b.textContent).toBe('N')
    h.dispose()
  })

  test('tk-dock-tab draws the pill PanelTab.vue draws; the close button closes without reaching the tab', async () => {
    const { Kit } = await import('../src/kit/runtime')
    const { dockTab } = await import('../src/kit/components/dockTab')
    const kit = new Kit({ log() {}, explain: () => '' })
    kit.register('tk', true, dockTab)
    const closed: unknown[] = []
    const h = kit.create('tk-dock-tab', { title: 'Files', panel: 'files', active: true, onClose: (v: unknown) => closed.push(v) }, 'me')
    const tab = h.el.querySelector('.tk-tab')!
    expect(tab.getAttribute('role')).toBe('tab')
    expect(tab.getAttribute('data-tk-panel')).toBe('files')
    expect(tab.getAttribute('data-tk-state')).toBe('active')
    expect(tab.getAttribute('aria-selected')).toBe('true')
    const close = tab.querySelector<HTMLButtonElement>('button.tk-tab-close')!
    expect(close.getAttribute('aria-label')).toBe('Close Files')
    expect(close.getAttribute('title')).toBe('Close panel')
    const reached: string[] = []
    h.el.addEventListener('pointerdown', () => reached.push('down'))
    close.dispatchEvent(new window.Event('pointerdown', { bubbles: true, cancelable: true }))
    expect(reached).toEqual([])
    close.click()
    expect(closed).toEqual(['files'])
    h.update({ active: false })
    expect(tab.hasAttribute('data-tk-state')).toBe(false)
    h.dispose()
  })
})
