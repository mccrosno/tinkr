// Mount Vue components on the test page. Vue's own DOM renderer keeps the `document` it
// found when it was first imported, which in a full test run is often before any test file
// installed one; this renderer reads the current `document` every time instead. It handles
// what render functions in tests use: elements, text, class, style, attributes, DOM
// properties, listeners and scoped-style ids.
import { createRenderer, type Component, type RendererOptions } from 'vue'

type Invoker = EventListener & { value: unknown }
const SVG_NS = 'http://www.w3.org/2000/svg'

const options: RendererOptions<Node, Element> = {
  insert: (child, parent, anchor) => void parent.insertBefore(child, anchor ?? null),
  remove: (child) => child.parentNode?.removeChild(child),
  createElement: (tag, namespace) => (namespace === 'svg' ? document.createElementNS(SVG_NS, tag) : document.createElement(tag)),
  createText: (text) => document.createTextNode(text),
  createComment: (text) => document.createComment(text),
  setText: (node, text) => void (node.nodeValue = text),
  setElementText: (el, text) => void (el.textContent = text),
  parentNode: (node) => node.parentNode as Element | null,
  nextSibling: (node) => node.nextSibling,
  querySelector: (selector) => document.querySelector(selector),
  setScopeId: (el, id) => el.setAttribute(id, ''),
  patchProp(el, key, prev, next) {
    if (key === 'class') {
      if (next === null || next === undefined) el.removeAttribute('class')
      else el.setAttribute('class', String(next))
    } else if (key === 'style') {
      if (typeof next === 'string') el.setAttribute('style', next)
      else {
        el.removeAttribute('style')
        for (const [k, v] of Object.entries((next ?? {}) as Record<string, string>)) (el as HTMLElement).style.setProperty(k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), v)
      }
    } else if (/^on[A-Z]/.test(key)) {
      const store = el as Element & { _vei?: Record<string, Invoker> }
      const invokers = (store._vei ??= {})
      const type = key.slice(2).toLowerCase()
      const existing = invokers[key]
      if (next && existing) existing.value = next
      else if (next) {
        const invoker = ((e: Event) => (invoker.value as (e: Event) => void)(e)) as Invoker
        invoker.value = next
        invokers[key] = invoker
        el.addEventListener(type, invoker)
      } else if (existing) {
        el.removeEventListener(type, existing)
        delete invokers[key]
      }
    } else if (key in el && !key.includes('-') && typeof next !== 'object') {
      ;(el as unknown as Record<string, unknown>)[key] = next
    } else if (next === null || next === undefined || next === false) el.removeAttribute(key)
    else el.setAttribute(key, next === true ? '' : String(next))
    void prev
  },
}

const renderer = createRenderer(options)

/** Mount `component` in a new element on the page. */
export function mountVue(component: Component) {
  const el = document.createElement('div')
  document.body.append(el)
  const app = renderer.createApp(component)
  app.mount(el)
  return {
    el,
    unmount() {
      app.unmount()
      el.remove()
    },
  }
}
