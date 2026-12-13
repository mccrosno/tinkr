// Shared by the protected view tests (skinPermission, skinQuestion): a page-less host for one
// target, with a fake geometry (happy-dom has no layout) that gives each element its own box and
// finds the element under a point.

import { createBinder } from '../src/kit/model/bundle'
import type { Geometry } from '../src/kit/skin/conformance'
import { hostSkin, type HostOptions, type SkinHost } from '../src/kit/skin/host'
import { SkinRegistry } from '../src/kit/skin/registry'
import type { SkinTarget } from '../src/kit/skin/types'

/** Frames run on the next microtask. */
export const microFrame = (fn: () => void) => {
  let live = true
  queueMicrotask(() => live && fn())
  return () => void (live = false)
}
export const tick = () => new Promise((r) => setTimeout(r, 0))

/** Every element is a 30×30 box in a column of its own; hit-testing finds the element at a point. */
export function columnGeometry(over: Partial<Geometry> = {}): Geometry & { cover: Element | null } {
  const boxes = new Map<Element, { left: number; top: number; width: number; height: number }>()
  const geo: Geometry & { cover: Element | null } = {
    cover: null,
    rect: (el) => {
      let box = boxes.get(el)
      if (!box) boxes.set(el, (box = { left: 10, top: 10 + boxes.size * 40, width: 30, height: 30 }))
      return box
    },
    style: () => ({ display: 'block', visibility: 'visible', opacity: '1', transform: 'none', color: '', backgroundColor: '', fontSize: '13px' }),
    hit: (x, y) => {
      if (geo.cover) return geo.cover
      for (const [el, b] of boxes) if (x >= b.left && x < b.left + b.width && y >= b.top && y < b.top + b.height) return el
      return null
    },
    viewport: () => ({ width: 800, height: 100000 }),
    ...over,
  }
  return geo
}

export function setupRegistry(...targets: SkinTarget<any>[]) {
  const logs: string[] = []
  const registry = new SkinRegistry({ log: (p, l, m) => void logs.push(`${p}:${l}:${m}`), notify: () => {} })
  for (const t of targets) registry.addTarget(t)
  return { registry, logs }
}

export function mountView<VM>(registry: SkinRegistry, target: string, ports: readonly string[], vm: VM, extra: Partial<HostOptions<VM>> = {}) {
  const abort = new AbortController()
  const box = document.createElement('div')
  document.body.append(box)
  let current = vm
  const portEls: Record<string, HTMLElement> = {}
  for (const name of ports) {
    const p = document.createElement('div')
    p.className = 'tk-port'
    p.setAttribute('data-tk-port', name)
    p.append(document.createElement('span')) // what Vue would have teleported in
    portEls[name] = p
  }
  const host: SkinHost = hostSkin<VM>({ registry, target, vm: () => current, binder: createBinder(), ports: portEls, signal: abort.signal, scoped: true, trustDefault: false, frame: microFrame, settleMs: 0, ...extra })
  box.append(host.el)
  return {
    host,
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
