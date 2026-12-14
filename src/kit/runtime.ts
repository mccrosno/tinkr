// Making component instances. A `Binding` is one use of a component: it finds the
// provider in the registry, checks the props, builds the element and keeps it right as
// props change and as the provider is replaced or removed (a plugin reloading). The
// element the consumer holds (`host`) never changes; what's inside it does.
//
// Missing, too old, throwing or badly configured components show a small placeholder
// and put one line in the Console. Nothing here throws at a consumer for those.

import type { AttachHandle, AttachInstance, ComponentContext, ComponentDefinition, ComponentHandle, Disposable } from '../plugins/api'
import { atLeast } from '../plugins/version'
import { h as makeH, svg as makeSvg } from './h'
import { ComponentRegistry, type Resolved } from './registry'
import { checkProps, eventProp } from './schema'
import { addToLayer, frame, observeSize } from './shared'

export type LogLevel = 'info' | 'warn' | 'error'

export interface Env {
  /** A line in the Console under `plugin`. */
  log(plugin: string, level: LogLevel, message: string): void
  /** Why `id` isn't there, for the placeholder's tooltip ("plugin x is turned off"). */
  explain(id: string): string
}

const SEEN_LIMIT = 500

interface Options {
  minVersion?: string
}

type Mode = 'element' | 'behavior'

/** The one use of a component. */
export class Binding {
  state: 'ready' | 'missing' | 'failed' = 'missing'
  private resolved: Resolved | null = null
  private instance: { el?: HTMLElement; slots?: Record<string, HTMLElement>; update?: AttachInstance['update']; dispose?: AttachInstance['dispose'] } | null = null
  /** Boxes handed out by `slot()` while the component isn't there; their content moves in when it is. */
  private fallbackSlots = new Map<string, HTMLElement>()
  private props: Record<string, unknown> = {}
  private cleanups: (() => void)[] = []
  private abort: AbortController | null = null
  private disposed = false
  private signature = ''
  /** Why it is missing, kept so a warning that was held back during startup can still say it. */
  private missingWhy = ''

  constructor(
    private kit: Kit,
    readonly id: string,
    private consumer: string,
    private raw: Record<string, unknown>,
    private options: Options,
    private mode: Mode,
    readonly host: HTMLElement,
    /** Tag hosts read their own attributes. */
    private readRaw?: (resolved: Resolved) => Record<string, unknown>,
  ) {}

  /** Build (or rebuild) what's inside the host. */
  mount() {
    if (this.disposed) return
    this.teardown()
    const r = this.kit.registry.resolve(this.id)
    if ('problem' in r) {
      this.resolved = null
      this.signature = ''
      return this.missing(r.problem)
    }
    this.resolved = r
    this.signature = r.signature
    const own = r.entry.def
    if (this.options.minVersion && !atLeast(own.version, this.options.minVersion)) {
      return this.missing(`it is version ${own.version} and ${this.options.minVersion} or newer is needed`)
    }
    if (r.kind !== this.mode) {
      return this.fail(r.kind === 'behavior' ? 'it adds behaviour to an element: use api.components.attach(id, element)' : 'it builds an element: use api.components.create(id, props)')
    }
    const input = this.readRaw ? { ...this.readRaw(r), ...this.raw } : this.raw
    const checked = checkProps(r.props, input, r.eventProps)
    for (const w of checked.warnings) this.kit.warnOnce(this.consumer, this.id, w)
    if (checked.errors.length) return this.fail(checked.errors.join('; '))
    this.props = checked.props
    this.abort = new AbortController()
    const ctx = this.context(r)
    try {
      const at = r.chain.findIndex((e) => (this.mode === 'element' ? e.def.create : e.def.attach))
      const maker = r.chain[at]!.def
      if (this.mode === 'element') {
        const base = baseOf(this.kit, r, at, ctx)
        const made = maker.create!(this.props, base ? { ...ctx, base } : ctx)
        if (!made || !(made.el instanceof HTMLElement)) throw new Error('create must return { el } with el an HTMLElement')
        this.instance = made
        this.mark(made.el, r)
        this.host.replaceChildren(made.el)
        this.adoptFallbackSlots(made.slots)
      } else {
        this.instance = maker.attach!(this.host, this.props, ctx) ?? {}
      }
      this.state = 'ready'
      this.host.setAttribute('data-tk-state', 'ready')
    } catch (e) {
      this.teardown()
      this.fail(e instanceof Error ? e.message : String(e))
    }
  }

  /** Change some props. */
  update(patch: Record<string, unknown>) {
    if (this.disposed) return
    this.raw = { ...this.raw, ...patch }
    const r = this.resolved
    if (this.state !== 'ready' || !r) {
      // Props that were wrong may be right now; a missing component waits for its provider.
      if (this.state === 'failed') this.mount()
      return
    }
    const input = this.readRaw ? { ...this.readRaw(r), ...this.raw } : this.raw
    const checked = checkProps(r.props, input, r.eventProps)
    for (const w of checked.warnings) this.kit.warnOnce(this.consumer, this.id, w)
    if (checked.errors.length) {
      this.kit.warnOnce(this.consumer, this.id, checked.errors.join('; '))
      return
    }
    const prev = this.props
    const keys = new Set([...Object.keys(prev), ...Object.keys(checked.props)])
    let same = true
    for (const key of keys) if (!Object.is(prev[key], checked.props[key])) same = false
    if (same) return
    this.props = checked.props
    try {
      this.instance?.update?.(this.props, prev)
    } catch (e) {
      this.kit.log(this.consumer, 'error', `component ${this.id}: update failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`)
    }
  }

  /** A slot's element: the component's, or a stand-in box until it is there. */
  slot(name: string): HTMLElement {
    const real = this.instance?.slots?.[name]
    if (real) return real
    let box = this.fallbackSlots.get(name)
    if (!box) {
      box = makeH('div.tk-component-slot')
      this.fallbackSlots.set(name, box)
      if (this.state !== 'ready') this.host.append(box)
    }
    return box
  }

  /** Content put in stand-in boxes goes into the component's own slots. */
  private adoptFallbackSlots(slots: Record<string, HTMLElement> | undefined) {
    for (const [name, box] of this.fallbackSlots) {
      const real = slots?.[name]
      if (real) {
        real.append(...box.childNodes)
        box.remove()
        this.fallbackSlots.delete(name)
      }
    }
  }

  /** The props in use now. */
  current() {
    return { ...this.props }
  }

  /** The registry changed: rebuild if what this one stands on was replaced. */
  refresh() {
    if (this.disposed) return
    const r = this.kit.registry.resolve(this.id)
    const signature = 'problem' in r ? '' : r.signature
    if (signature !== this.signature || (this.state === 'missing' && signature)) this.mount()
    else if (this.state === 'missing' && 'problem' in r) {
      this.missingWhy = r.problem
      this.paintMissing(r.problem)
    }
  }

  /** Startup is over: say now what is still missing, which `missing()` held back for this consumer. */
  warnIfStillMissing(consumer: string) {
    if (this.disposed || this.consumer !== consumer || this.state !== 'missing') return
    this.kit.warnOnce(this.consumer, this.id, `isn't available: ${this.missingWhy}`)
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.kit.bindings.delete(this)
    this.teardown()
    if (this.mode === 'element') this.host.replaceChildren()
    this.host.removeAttribute('data-tk-state')
  }

  // ---- inside -------------------------------------------------------------------

  private teardown() {
    this.abort?.abort()
    this.abort = null
    const inst = this.instance
    this.instance = null
    // The consumer's slot content outlives a rebuild: park it in stand-in boxes until the next mount.
    if (inst?.slots && !this.disposed) {
      for (const [name, real] of Object.entries(inst.slots)) {
        if (!real.firstChild) continue
        let box = this.fallbackSlots.get(name)
        if (!box) this.fallbackSlots.set(name, (box = makeH('div.tk-component-slot')))
        box.append(...real.childNodes)
      }
    }
    const cleanups = this.cleanups.splice(0).reverse()
    for (const fn of cleanups) this.guard('cleanup', fn)
    if (inst) this.guard('dispose', () => inst.dispose?.())
    this.state = 'missing'
  }

  private guard(what: string, fn: () => void) {
    try {
      fn()
    } catch (e) {
      this.kit.log(this.consumer, 'error', `component ${this.id}: ${what} failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`)
    }
  }

  private missing(why: string) {
    this.state = 'missing'
    this.missingWhy = why
    // Tinkr's own controls are drawn before the plugin that registers its components has run; they fill in
    // when it does, so the warning waits until startup is over (`finishStartUp`) and only says what is still missing.
    if (!this.kit.holdsWarnings(this.consumer)) this.kit.warnOnce(this.consumer, this.id, `isn't available: ${why}`)
    this.paintMissing(why)
  }

  private fail(why: string) {
    this.state = 'failed'
    this.kit.warnOnce(this.consumer, this.id, `couldn't be drawn: ${why}`)
    this.paintMissing(why)
  }

  /** The placeholder: the id as text, the reason in the tooltip. Behaviours have none. */
  private paintMissing(why: string) {
    this.host.setAttribute('data-tk-state', this.state)
    if (this.mode !== 'element') return
    const note = makeH('span.tk-component-missing', { text: this.id, title: `${this.id}: ${this.kit.env.explain(this.id) || why}` })
    note.dataset.tkPart = 'component.missing'
    this.host.replaceChildren(note, ...this.fallbackSlots.values())
  }

  /** The root carries the parts every component has: data-tk-part="component" and component.<id>. */
  private mark(el: HTMLElement, r: Resolved) {
    const have = el.getAttribute('data-tk-part')
    const parts = ['component', `component.${this.id}`]
    el.setAttribute('data-tk-part', have ? `${parts.join(' ')} ${have}` : parts.join(' '))
    el.setAttribute('data-tk-component', this.id)
    el.classList.add('tk-c')
    this.host.setAttribute('data-tk-component', this.id)
    this.host.setAttribute('data-tk-display', r.entry.def.display ?? 'contents')
  }

  private context(r: Resolved): ComponentContext {
    const signal = this.abort!.signal
    const consumer = this.consumer
    const id = this.id
    const kit = this.kit
    const track = (fn: () => void) => void this.cleanups.push(fn)
    const stale = () => this.disposed || signal.aborted
    const frames = new Map<() => void, () => void>()
    track(() => {
      for (const cancel of [...frames.values()]) cancel()
    })
    return {
      id,
      plugin: r.entry.plugin,
      h: makeH as unknown as ComponentContext['h'],
      svg: makeSvg,
      host: this.host,
      signal,
      emit: (event, detail) => {
        if (!r.events.includes(event)) throw new Error(`component ${id} doesn't declare the event "${event}" (events: ${r.events.join(', ') || 'none'})`)
        if (stale()) return
        const callback = this.props[eventProp(event)]
        if (typeof callback === 'function') this.guard(`its ${eventProp(event)} callback`, () => callback(detail))
        this.host.dispatchEvent(new CustomEvent(`tk-${event}`, { detail, bubbles: true }))
      },
      onDispose: (fn) => track(fn),
      observeSize: (el, fn) => track(observeSize(el, (w, hgt) => !stale() && fn(w, hgt))),
      frame: (fn) => {
        // The same function queued twice before the frame runs once.
        const queued = frames.get(fn)
        if (queued) return queued
        const cancel = () => {
          frames.delete(fn)
          cancelShared()
        }
        const cancelShared = frame(() => {
          frames.delete(fn)
          if (!stale()) fn()
        })
        frames.set(fn, cancel)
        return cancel
      },
      layer: (el) => {
        const placed = addToLayer(el)
        track(placed.remove)
        return placed
      },
      use: (childId, props, options) => {
        const child = kit.create(childId, props, consumer, options)
        track(() => child.dispose())
        return child
      },
      log: (level, message) => kit.log(consumer, level, `component ${id}: ${message}`),
    }
  }
}

/** What `ctx.base` offers: build the component this one extends, with the same props. */
function baseOf(kit: Kit, r: Resolved, level: number, ctx: ComponentContext): ComponentContext['base'] {
  const next = r.chain[level + 1]
  if (!next) return undefined
  const maker = r.chain.slice(level + 1).find((e) => e.def.create)
  if (!maker) return undefined
  return {
    create(props) {
      const raw = props ?? {}
      const checked = checkProps(r.props, raw, r.eventProps)
      const deeper = baseOf(kit, r, level + 1, ctx)
      return maker.def.create!(checked.props, deeper ? { ...ctx, base: deeper } : ctx)
    },
  }
}

const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())
const camel = (name: string) => name.replace(/-([a-z0-9])/g, (_m, c: string) => c.toUpperCase())

/** Attribute text → a prop value, by the prop's type. */
function fromAttribute(type: string | undefined, text: string | null): unknown {
  if (text === null) return undefined
  if (type === 'array' || type === 'object' || type === 'any') {
    try {
      return JSON.parse(text)
    } catch {
      return type === 'any' ? text : undefined
    }
  }
  if (type === 'boolean') return text === 'false' ? false : true
  return text
}

export class Kit {
  readonly registry = new ComponentRegistry()
  readonly bindings = new Set<Binding>()
  private sheets = new Map<string, HTMLStyleElement>()
  private defined = new Set<string>()
  private seen = new Set<string>()

  constructor(readonly env: Env) {
    // One listener for every binding: each only rebuilds if what it stands on changed.
    this.registry.onDidChange(() => {
      for (const binding of [...this.bindings]) binding.refresh()
    })
  }

  log(plugin: string, level: LogLevel, message: string) {
    this.env.log(plugin, level, message)
  }

  /** Consumers whose "isn't available" warnings are held back until `finishStartUp`. */
  private starting = new Set<string>()

  /** From now until `finishStartUp(consumer)`, a missing component of this consumer's doesn't warn yet. */
  beginStartUp(consumer: string) {
    this.starting.add(consumer)
  }

  holdsWarnings(consumer: string) {
    return this.starting.has(consumer)
  }

  /** Startup is over: whatever this consumer still can't find is a real problem, so warn about it now. */
  finishStartUp(consumer: string) {
    if (!this.starting.delete(consumer)) return
    for (const binding of [...this.bindings]) binding.warnIfStillMissing(consumer)
  }

  /** One warning per consumer, component and message; a Console line and a browser console one. */
  warnOnce(consumer: string, id: string, message: string) {
    const key = `${consumer}\u0000${id}\u0000${message}`
    if (this.seen.has(key)) return
    if (this.seen.size >= SEEN_LIMIT) this.seen.clear()
    this.seen.add(key)
    const text = `component ${id} ${message}`
    console.warn(`[${consumer}] ${text}`)
    this.env.log(consumer, 'warn', text)
  }

  // ---- registering ----------------------------------------------------------------

  /** Register for a plugin; the result removes it, its CSS, and (not the custom element, which can't be undone) nothing else. */
  register(plugin: string, builtIn: boolean, def: ComponentDefinition): Disposable {
    const made = this.registry.register(plugin, builtIn, def)
    const id = made.entry.id
    if (def.css) this.setCss(id, def.css)
    this.defineElement(id)
    return {
      dispose: () => {
        made.dispose()
        this.removeCss(id)
      },
    }
  }

  private setCss(id: string, css: string) {
    let el = this.sheets.get(id)
    if (!el) {
      el = document.createElement('style')
      el.setAttribute('data-tk-component-css', id)
      document.head.append(el)
      this.sheets.set(id, el)
    }
    // Below the theme's CSS and plugins' (which are outside any layer), above nothing of Tinkr's.
    el.textContent = `@layer tinkr-components {\n${css}\n}`
  }

  private removeCss(id: string) {
    this.sheets.get(id)?.remove()
    this.sheets.delete(id)
  }

  // ---- making ---------------------------------------------------------------------

  create(id: string, props: Record<string, unknown> | undefined, consumer: string, options: Options = {}): ComponentHandle {
    const host = document.createElement('span')
    host.setAttribute('data-tk-component', id)
    const binding = new Binding(this, id, consumer, { ...(props ?? {}) }, options, 'element', host)
    this.bindings.add(binding)
    binding.mount()
    return {
      id,
      el: host,
      get state() {
        return binding.state
      },
      update: (patch) => binding.update(patch ?? {}),
      props: () => binding.current(),
      slot: (name) => binding.slot(String(name)),
      dispose: () => binding.dispose(),
    }
  }

  attach(id: string, root: HTMLElement, props: Record<string, unknown> | undefined, consumer: string, options: Options = {}): AttachHandle {
    const binding = new Binding(this, id, consumer, { ...(props ?? {}) }, options, 'behavior', root)
    this.bindings.add(binding)
    binding.mount()
    return {
      id,
      get state() {
        return binding.state
      },
      update: (patch) => binding.update(patch ?? {}),
      dispose: () => binding.dispose(),
    }
  }

  // ---- the tag --------------------------------------------------------------------

  /**
   * Define `<id>` once. A custom element can't be undefined, so the class looks the registry
   * up live: while nothing provides the id it shows the placeholder, and a reload leaves
   * nothing but this empty class. Props come from attributes (lists and objects as JSON)
   * and from `el.update({...})`.
   */
  private defineElement(id: string) {
    if (this.defined.has(id) || typeof customElements === 'undefined') return
    this.defined.add(id)
    if (customElements.get(id)) return
    const kit = this
    const first = this.registry.resolve(id)
    const observed = 'problem' in first ? [] : Object.keys(first.props).map(kebab)
    class ComponentElement extends HTMLElement {
      static observedAttributes = observed
      binding: Binding | null = null

      connectedCallback() {
        if (this.binding) return
        const binding = new Binding(
          kit,
          id,
          'tk',
          {},
          { minVersion: this.getAttribute('min-version') ?? undefined },
          'element',
          this,
          (r) => {
            const out: Record<string, unknown> = {}
            for (const [name, spec] of Object.entries(r.props)) {
              const v = fromAttribute(spec.type, this.getAttribute(kebab(name)))
              if (v !== undefined) out[name] = v
            }
            return out
          },
        )
        this.binding = binding
        kit.bindings.add(binding)
        binding.mount()
      }

      disconnectedCallback() {
        // Moving a panel removes and re-adds its elements in one go: wait to see if it's back.
        queueMicrotask(() => {
          if (this.isConnected || !this.binding) return
          this.binding.dispose()
          this.binding = null
        })
      }

      attributeChangedCallback(name: string, _old: string | null, value: string | null) {
        const r = this.binding && kit.registry.resolve(id)
        if (!this.binding || !r || 'problem' in r) return
        const prop = camel(name)
        const v = fromAttribute(r.props[prop]?.type, value)
        this.binding.update({ [prop]: v })
      }

      /** Change some props (functions and big data can't be attributes). */
      update(patch: Record<string, unknown>) {
        this.binding?.update(patch)
      }

      get props() {
        return this.binding?.current() ?? {}
      }

      /** A place for your own elements, as `ComponentHandle.slot`. */
      getSlot(name: string) {
        return this.binding ? this.binding.slot(name) : document.createElement('div')
      }
    }
    try {
      customElements.define(id, ComponentElement)
    } catch (e) {
      console.warn(`couldn't define <${id}>:`, e)
    }
  }
}
