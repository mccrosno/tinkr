// A small DOM for tests of code that builds elements (src/kit). Tinkr's other tests keep
// DOM out of the logic; components can't, so this installs happy-dom's window as globals
// for one test file and puts back what was there. Real behaviour (layout, focus, hover,
// WebKitGTK) still needs a real browser: see SPEC.md "Plugin UI components".

import { Window } from 'happy-dom'

const NAMES = ['window', 'document', 'HTMLElement', 'Element', 'Node', 'SVGElement', 'customElements', 'CustomEvent', 'Event', 'KeyboardEvent', 'MouseEvent', 'PointerEvent', 'requestAnimationFrame', 'cancelAnimationFrame', 'ResizeObserver', 'getComputedStyle', 'MutationObserver'] as const

export class FakeResizeObserver {
  static all = new Set<FakeResizeObserver>()
  targets = new Set<Element>()
  constructor(public cb: (entries: { target: Element; contentRect: { width: number; height: number } }[]) => void) {
    FakeResizeObserver.all.add(this)
  }
  observe(el: Element) {
    this.targets.add(el)
  }
  unobserve(el: Element) {
    this.targets.delete(el)
  }
  disconnect() {
    this.targets.clear()
    FakeResizeObserver.all.delete(this)
  }
  /** Tests call this to say an element got a size. */
  static resize(el: Element, width: number, height: number) {
    for (const o of FakeResizeObserver.all) if (o.targets.has(el)) o.cb([{ target: el, contentRect: { width, height } }])
  }
}

export function installDom() {
  const win = new Window({ url: 'http://localhost/' })
  const g = globalThis as unknown as Record<string, unknown>
  const before = new Map<string, unknown>()
  for (const name of NAMES) before.set(name, g[name])
  const w = win as unknown as Record<string, unknown>
  for (const name of NAMES) if (name in w) g[name] = w[name]
  g.window = win
  g.document = win.document
  g.customElements = win.customElements
  g.ResizeObserver = FakeResizeObserver
  g.requestAnimationFrame = (fn: () => void) => setTimeout(fn, 0) as unknown as number
  g.cancelAnimationFrame = (id: number) => clearTimeout(id)
  return {
    window: win,
    document: win.document,
    uninstall() {
      for (const name of NAMES) {
        if (before.get(name) === undefined) delete g[name]
        else g[name] = before.get(name)
      }
      win.close()
    },
  }
}

/** Wait for queued frames and microtasks. */
export const settle = () => new Promise<void>((r) => setTimeout(r, 5))
