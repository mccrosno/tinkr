// `api.ui.modify`: styles a plugin keeps on Tinkr's own elements, to move or restyle the
// real thing. They're inline styles, so they need no selector and can be changed every
// frame. What the element had before is remembered and put back.
//
// Nothing here needs a page (it's handed one), so it can be tested.

import { isHidden } from '../plugins/hidden'
import type { Modification, Target } from '../plugins/api'
import { parseTarget, type Query } from './targets'

// The cards where Claude asks the user something: plugins don't move or change them.
import { CARDS } from './protected'
export { CARDS, PENDING_CARDS } from './protected'

/**
 * Is this a card or inside one, or does it hold a card that's waiting? The second covers
 * the message around a card, and `chat` as a whole, for as long as the user has to answer.
 */
export function offLimits(el: { closest(selector: string): unknown; contains(other: never): boolean }, pending: unknown[]) {
  return !!el.closest(CARDS) || pending.some((card) => el.contains(card as never))
}

/** The part of an element's `style` that's used (tests pass a fake). */
export interface InlineStyle {
  readonly length: number
  [index: number]: string
  getPropertyValue(name: string): string
  getPropertyPriority(name: string): string
  setProperty(name: string, value: string, priority?: string): void
  removeProperty(name: string): unknown
}

export interface Declaration {
  value: string
  /** "important" or "". */
  priority: string
}

/** By property name. Never a shorthand: `margin` is held as its four sides. */
export type Declarations = Map<string, Declaration>

/** "borderRadius" is accepted for "border-radius"; custom properties are kept as written. */
export const cssName = (name: string) => (name.startsWith('--') ? name : name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`))

/**
 * What a plugin asked for, checked by the browser: `probe` gives an empty style to try
 * each property on. A property or value it doesn't understand throws, so a typo fails
 * loudly instead of doing nothing.
 */
export function toDeclarations(styles: unknown, probe: () => InlineStyle): Declarations {
  if (!styles || typeof styles !== 'object' || Array.isArray(styles)) throw new Error('api.ui.modify: styles is an object such as { translate: "0 -4px" }')
  const out: Declarations = new Map()
  for (const [key, given] of Object.entries(styles)) {
    if (typeof given !== 'string' && typeof given !== 'number') throw new Error(`api.ui.modify: the value of "${key}" should be a string`)
    let value = String(given).trim()
    // An empty value means "leave this one alone".
    if (!value) continue
    const important = /\s*!\s*important$/i
    const priority = important.test(value) ? 'important' : ''
    value = value.replace(important, '')
    const style = probe()
    style.setProperty(cssName(key), value)
    // A shorthand shows up as the properties it stands for.
    const names = Array.from({ length: style.length }, (_, i) => style[i])
    if (!names.length) throw new Error(`api.ui.modify: "${key}: ${value}" isn't CSS this window understands`)
    for (const name of names) {
      const expanded = style.getPropertyValue(name)
      // With var() the browser can't tell which part goes to which property.
      if (!expanded) throw new Error(`api.ui.modify: "${key}" stands for several properties, so it can't take var(); set those one by one`)
      out.set(name, { value: expanded, priority })
    }
  }
  return out
}

/** Whose style wins where two want the same property: the later plugin name, then the newer. */
export interface Owner {
  plugin: string
  order: number
}

const stronger = (a: Owner, b: Owner) => (a.plugin !== b.plugin ? a.plugin > b.plugin : a.order > b.order)

interface Held {
  /** The element's own value, to put back. */
  own: Declaration
  /** What's in the element since the last write, as the browser reads it back. */
  written: Declaration | null
  /** What was asked for in that write. */
  from: Declaration | null
  wanted: Map<Owner, Declaration>
}

const read = (style: InlineStyle, name: string): Declaration => ({ value: style.getPropertyValue(name), priority: style.getPropertyPriority(name) })
const same = (a: Declaration, b: Declaration) => a.value === b.value && a.priority === b.priority

function put(style: InlineStyle, name: string, { value, priority }: Declaration) {
  if (value) style.setProperty(name, value, priority)
  else style.removeProperty(name)
}

/** Who wants what on which element, so that undoing one leaves the others in place. */
export class StyleLayers<E extends { style: InlineStyle }> {
  private elements = new Map<E, Map<string, Held>>()

  /**
   * What `owner` wants on `el` now; an empty map takes it all back. Calling it again
   * with the same thing writes nothing, unless Tinkr has changed the value meanwhile:
   * then that becomes the value to put back, and the plugin's goes on top again.
   */
  set(el: E, owner: Owner, wanted: Declarations) {
    let properties = this.elements.get(el)
    if (!properties) {
      if (!wanted.size) return
      this.elements.set(el, (properties = new Map()))
    }
    for (const [name, held] of properties) {
      if (!held.wanted.has(owner) || wanted.has(name)) continue
      held.wanted.delete(owner)
      this.write(el.style, name, held)
      if (!held.wanted.size) properties.delete(name)
    }
    for (const [name, declaration] of wanted) {
      let held = properties.get(name)
      if (!held) properties.set(name, (held = { own: read(el.style, name), written: null, from: null, wanted: new Map() }))
      held.wanted.set(owner, declaration)
      this.write(el.style, name, held)
    }
    if (!properties.size) this.elements.delete(el)
  }

  private write(style: InlineStyle, name: string, held: Held) {
    const changed = held.written !== null && !same(read(style, name), held.written)
    if (changed) held.own = read(style, name)
    let top: [Owner, Declaration] | undefined
    for (const entry of held.wanted) if (!top || stronger(entry[0], top[0])) top = entry
    if (!top) return put(style, name, held.own)
    if (!changed && held.from && same(held.from, top[1])) return
    put(style, name, top[1])
    held.written = read(style, name)
    held.from = top[1]
  }
}

/** What modifications need of the window. */
export interface ModifyPage<E> {
  find(query: Query): E[]
  pendingCards(): unknown[]
  probe(): InlineStyle
}

/** One modification as it is now, for the report Claude reads. */
export interface ModificationState {
  target: Target
  /** As the plugin wrote them. */
  styles: [string, string][]
  elements: number
  /** Matches it isn't allowed to change right now. */
  leftAlone: number
}

interface Entry<E> extends Owner {
  target: Target
  query: Query
  styles: [string, string][]
  wanted: Declarations
  elements: Set<E>
  leftAlone: number
  warned: boolean
  warn(message: string): void
}

type Element_ = { style: InlineStyle; closest(selector: string): unknown; contains(other: never): boolean }

export class Modifications<E extends Element_> {
  private entries = new Set<Entry<E>>()
  private layers = new StyleLayers<E>()
  private made = 0

  constructor(private page: ModifyPage<E>) {}

  get size() {
    return this.entries.size
  }

  /** `removed` is called after it's been disposed. */
  add(plugin: string, target: Target, styles: unknown, warn: (message: string) => void, removed: () => void = () => {}): Modification {
    const query = parseTarget(target)
    const part = typeof target === 'string' ? target : 'part' in target ? target.part : undefined
    if (part === 'chat.permission') throw new Error("api.ui.modify: cards where Claude asks the user can't be moved or restyled")
    const wanted = toDeclarations(styles, this.page.probe)
    const entry: Entry<E> = { plugin, order: this.made++, target, query, styles: written(styles), wanted, elements: new Set(), leftAlone: 0, warned: false, warn }
    this.entries.add(entry)
    this.apply(entry, this.page.pendingCards())
    return {
      set: (next) => {
        if (!this.entries.has(entry)) return
        entry.wanted = toDeclarations(next, this.page.probe)
        entry.styles = written(next)
        this.apply(entry, this.page.pendingCards())
      },
      dispose: () => {
        if (!this.entries.delete(entry)) return
        for (const el of entry.elements) this.layers.set(el, entry, new Map())
        entry.elements.clear()
        removed()
      },
    }
  }

  /** The page changed: reach elements that appeared, and let go of those that went. */
  sync() {
    if (!this.entries.size) return
    const pending = this.page.pendingCards()
    for (const entry of this.entries) this.apply(entry, pending)
  }

  private apply(entry: Entry<E>, pending: unknown[]) {
    const found = isHidden(entry.plugin) ? [] : this.page.find(entry.query)
    const allowed = new Set(found.filter((el) => !offLimits(el, pending)))
    entry.leftAlone = found.length - allowed.size
    if (entry.leftAlone && !entry.warned) {
      entry.warned = true
      entry.warn("ui.modify left an element alone: cards where Claude asks the user can't be moved or restyled, nor what holds one that's waiting")
    }
    for (const el of entry.elements) if (!allowed.has(el)) this.layers.set(el, entry, new Map())
    for (const el of allowed) this.layers.set(el, entry, entry.wanted)
    entry.elements = allowed
  }

  /** The modifications one plugin has, in the order it made them. */
  of(plugin: string): ModificationState[] {
    return [...this.entries]
      .filter((e) => e.plugin === plugin)
      .map((e) => ({ target: e.target, styles: e.styles, elements: e.elements.size, leftAlone: e.leftAlone }))
  }

  plugins() {
    return [...new Set([...this.entries].map((e) => e.plugin))]
  }
}

/** The styles as the plugin wrote them, without the empty ones. */
const written = (styles: unknown): [string, string][] =>
  Object.entries(styles as Record<string, unknown>)
    .map(([name, value]): [string, string] => [cssName(name), String(value).trim()])
    .filter(([, value]) => value)
