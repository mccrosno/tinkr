// Drawing a compiled template (template/compile.ts) and keeping it up to date. The result
// has the same shape as a code skin's (`SkinInstance`), so the host treats both alike.
//
// How it stays cheap (docs/design/skins-3.1.0.md §5):
//  - parts that never change are built once per template and cloned;
//  - an update visits only bindings; a tk-for item whose VM object kept its identity (and
//    whose body reads nothing but its item, $index and $count) is skipped;
//  - tk-for keeps each item's elements by key and only moves what moved;
//  - words go in as text nodes, never as markup. Bundles go through the binder.

import type { Bundle, IconRef } from '../model/bundle'
import type { CCond, CElement, CFor, CIf, CNode, CompiledTemplate, CText, Ref } from './template/compile'
import { dataValue, varValue } from './template/parse'
import type { Mountable, SkinInstance } from './types'

const SVG_NS = 'http://www.w3.org/2000/svg'

/** What a template is drawn with: the host's binder, icons, ports and the default skin. */
export interface RenderEnv<VM> {
  bind(el: Element, bundle: Bundle): void
  /** The element no longer carries `key` (it was removed). */
  unbind(el: Element, key: string): void
  icon(ref: IconRef, className?: string): SVGElement
  port(name: string): HTMLElement
  base?: Mountable<VM>
}

interface Frame {
  item: unknown
  index: number
  count: number
}

interface Part {
  /** Put (or move) its nodes before `before`. */
  insert(parent: Node, before: Node | null): void
  /** Its first and last node in the page. */
  first(): Node
  last(): Node
  update(vm: unknown, frames: Frame[]): void
  remove(): void
}

function read(ref: Ref, vm: unknown, frames: Frame[]): unknown {
  if (ref.special) {
    const f = frames[ref.frame]!
    return ref.special === 'index' ? f.index : f.count
  }
  let v: unknown = ref.frame === -1 ? vm : frames[ref.frame]!.item
  for (const seg of ref.segs) {
    if (v === null || v === undefined || typeof v !== 'object') return undefined
    v = (v as Record<string, unknown>)[seg]
  }
  return v
}

function test(c: CCond, vm: unknown, frames: Frame[]): boolean {
  const v = read(c.ref, vm, frames)
  if (!c.op) return c.not ? !v : !!v
  const w = c.value
  switch (c.op) {
    case '==':
      return (v ?? null) === w
    case '!=':
      return (v ?? null) !== w
    case '<':
      return typeof v === 'number' && v < (w as number)
    case '<=':
      return typeof v === 'number' && v <= (w as number)
    case '>':
      return typeof v === 'number' && v > (w as number)
    case '>=':
      return typeof v === 'number' && v >= (w as number)
  }
}

const show = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '')

/** Elements that never change, built once per template and cloned for each use. */
const prototypes = new WeakMap<CElement, Element>()

export function renderTemplate<VM>(compiled: CompiledTemplate, env: RenderEnv<VM>): Mountable<VM> {
  function build(node: CElement): Element {
    const el = node.svg ? document.createElementNS(SVG_NS, node.tag) : document.createElement(node.tag)
    if (node.classes.length) el.setAttribute('class', node.classes.join(' '))
    for (const [k, v] of node.attrs) el.setAttribute(k, v)
    if (node.tag === 'button') el.setAttribute('type', 'button')
    return el
  }

  function fixed(node: CElement): Element {
    let proto = prototypes.get(node)
    if (!proto) {
      proto = build(node)
      for (const child of node.children) {
        if (child.kind === 'element') proto.append(fixed(child))
        else proto.append((child as CText).parts.join(''))
      }
      prototypes.set(node, proto)
    }
    return proto.cloneNode(true) as Element
  }

  function part(node: CNode): Part {
    switch (node.kind) {
      case 'text':
        return textPart(node)
      case 'if':
        return ifPart(node)
      case 'for':
        return forPart(node)
      case 'element':
        if (node.fixed) return staticPart(fixed(node))
        if (node.tag === 'tk-icon') return iconPart(node)
        if (node.tag === 'tk-port') return staticPart(env.port(node.port!))
        if (node.tag === 'tk-base') return basePart()
        return elementPart(node)
    }
  }

  function staticPart(el: Node): Part {
    return {
      insert: (parent, before) => void parent.insertBefore(el, before),
      first: () => el,
      last: () => el,
      update() {},
      remove: () => void el.parentNode?.removeChild(el),
    }
  }

  function textPart(node: CText): Part {
    const t = document.createTextNode('')
    const dynamic = node.parts.some((p) => typeof p !== 'string')
    if (!dynamic) t.data = node.parts.join('')
    return {
      insert: (parent, before) => void parent.insertBefore(t, before),
      first: () => t,
      last: () => t,
      update(vm, frames) {
        if (!dynamic) return
        const text = node.parts.map((p) => (typeof p === 'string' ? p : show(read(p, vm, frames)))).join('')
        if (t.data !== text) t.data = text
      },
      remove: () => t.remove(),
    }
  }

  function classes(el: Element, node: CElement, vm: unknown, frames: Frame[]) {
    for (const { name, cond } of node.classBinds) el.classList.toggle(name, test(cond, vm, frames))
  }

  function iconPart(node: CElement): Part {
    const anchor = document.createComment('tk-icon')
    let drawn: SVGElement | null = null
    let d: string | null = null
    return {
      insert(parent, before) {
        parent.insertBefore(anchor, before)
        if (drawn) parent.insertBefore(drawn, anchor)
      },
      first: () => drawn ?? anchor,
      last: () => anchor,
      update(vm, frames) {
        const ref = read(node.bind!, vm, frames) as IconRef | null | undefined
        const next = ref && typeof ref.d === 'string' ? ref.d : null
        if (next !== d) {
          drawn?.remove()
          drawn = next ? env.icon(ref!, node.classes.join(' ') || undefined) : null
          if (drawn) anchor.parentNode?.insertBefore(drawn, anchor)
          d = next
        }
        if (drawn) classes(drawn, node, vm, frames)
      },
      remove() {
        drawn?.remove()
        anchor.remove()
      },
    }
  }

  function basePart(): Part {
    const box = document.createElement('div')
    box.className = 'tk-skin-base'
    let inst: SkinInstance<VM> | null = null
    let last: VM | null = null
    return {
      insert: (parent, before) => void parent.insertBefore(box, before),
      first: () => box,
      last: () => box,
      update(vm) {
        if (!env.base) return
        if (!inst) inst = env.base.mount(box, vm as VM)
        else if (vm !== last) inst.update(vm as VM, last as VM)
        last = vm as VM
      },
      remove() {
        inst?.dispose?.()
        box.remove()
      },
    }
  }

  function elementPart(node: CElement): Part {
    const el = node.tag === 'tk-text' ? document.createElement('span') : build(node)
    if (node.tag === 'tk-text') {
      el.classList.add('tk-skin-text')
      if (node.classes.length) el.classList.add(...node.classes)
    }
    const kids = node.children.map(part)
    for (const k of kids) k.insert(el, null)
    let key: string | null = null
    return {
      insert: (parent, before) => void parent.insertBefore(el, before),
      first: () => el,
      last: () => el,
      update(vm, frames) {
        if (node.tag === 'tk-text') {
          const text = show(read(node.bind!, vm, frames))
          if (el.textContent !== text) el.textContent = text
        } else if (node.bind) {
          const bundle = read(node.bind, vm, frames) as Bundle | undefined
          if (bundle && typeof bundle === 'object') {
            if (key !== null && key !== bundle.key) env.unbind(el, key)
            env.bind(el, bundle)
            key = bundle.key
          }
        }
        for (const { name, ref } of node.dataBinds) {
          const v = read(ref, vm, frames)
          const text = typeof v === 'boolean' ? String(v) : show(v)
          if (v === null || v === undefined || !dataValue(text)) el.removeAttribute(name)
          else if (el.getAttribute(name) !== text) el.setAttribute(name, text)
        }
        for (const { name, ref } of node.styles) {
          const v = read(ref, vm, frames)
          const text = typeof v === 'number' && Number.isFinite(v) ? String(v) : typeof v === 'string' && varValue(v) ? v : null
          const style = (el as HTMLElement).style
          if (text === null) style.removeProperty(name)
          else if (style.getPropertyValue(name) !== text) style.setProperty(name, text)
        }
        classes(el, node, vm, frames)
        for (const k of kids) k.update(vm, frames)
      },
      remove() {
        if (key !== null) env.unbind(el, key)
        for (const k of kids) k.remove()
        el.remove()
      },
    }
  }

  function ifPart(node: CIf): Part {
    const anchor = document.createComment('tk-if')
    let at = -1
    let current: Part | null = null
    return {
      insert(parent, before) {
        current?.insert(parent, before)
        parent.insertBefore(anchor, before)
      },
      first: () => current?.first() ?? anchor,
      last: () => anchor,
      update(vm, frames) {
        const next = node.branches.findIndex((b) => b.cond === null || test(b.cond, vm, frames))
        if (next !== at) {
          current?.remove()
          current = next >= 0 ? part(node.branches[next]!.node) : null
          if (current && anchor.parentNode) current.insert(anchor.parentNode, anchor)
          at = next
        }
        current?.update(vm, frames)
      },
      remove() {
        current?.remove()
        anchor.remove()
      },
    }
  }

  function forPart(node: CFor): Part {
    const anchor = document.createComment('tk-for')
    interface Row {
      part: Part
      item: unknown
      index: number
      count: number
      /** Built but not yet in the page. */
      box: DocumentFragment | null
    }
    let rows = new Map<string, Row>()
    let order: Row[] = []
    return {
      insert(parent, before) {
        for (const row of order) row.part.insert(parent, before)
        parent.insertBefore(anchor, before)
      },
      first: () => order[0]?.part.first() ?? anchor,
      last: () => anchor,
      update(vm, frames) {
        const raw = read(node.list, vm, frames)
        const items = Array.isArray(raw) ? raw : []
        const next = new Map<string, Row>()
        const placed: Row[] = []
        items.forEach((item, index) => {
          const own = item && typeof item === 'object' ? (item as { key?: unknown }).key : undefined
          // Keyed by the item's key; a missing or repeated key falls back to the place in the list.
          let k = typeof own === 'string' ? `k:${own}` : `i:${index}`
          if (next.has(k)) k = `i:${index}`
          const inner = [...frames, { item, index, count: items.length }]
          let row = rows.get(k)
          if (!row) {
            const p = part(node.body)
            const box = document.createDocumentFragment()
            p.insert(box, null)
            p.update(vm, inner)
            row = { part: p, item, index, count: items.length, box }
          } else if (node.outer || row.item !== item || row.index !== index || row.count !== items.length) {
            row.part.update(vm, inner)
          }
          row.item = item
          row.index = index
          row.count = items.length
          next.set(k, row)
          placed.push(row)
        })
        for (const [k, row] of rows) if (next.get(k) !== row) row.part.remove()
        // In order before the anchor, moving only rows that are out of place.
        const parent = anchor.parentNode
        if (parent) {
          let cursor: Node = anchor
          for (let i = placed.length - 1; i >= 0; i--) {
            const row = placed[i]!
            if (row.box) {
              parent.insertBefore(row.box, cursor)
              row.box = null
            } else if (row.part.last().nextSibling !== cursor) {
              row.part.insert(parent, cursor)
            }
            cursor = row.part.first()
          }
        }
        rows = next
        order = placed
      },
      remove() {
        for (const row of rows.values()) row.part.remove()
        rows.clear()
        order = []
        anchor.remove()
      },
    }
  }

  return {
    mount(host, vm) {
      const parts = compiled.nodes.map(part)
      for (const p of parts) p.insert(host, null)
      for (const p of parts) p.update(vm, [])
      let last = vm
      return {
        el: host,
        update(next) {
          if (next === last) return
          last = next
          for (const p of parts) p.update(next, [])
        },
        dispose() {
          for (const p of parts) p.remove()
        },
      }
    },
  }
}
