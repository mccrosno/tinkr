// The Components panel: every component in the library, grouped by who provides it, each
// with a live example, its props, events, parts and tokens, and a snippet to copy. Plain
// DOM (no Vue), built with the components themselves where it can (the switches at the
// top are tk-segmented), so it's also the page to check components on.
//
// It costs nothing while it isn't on screen: `mount` only builds the bar. The list is made
// when the panel is first shown, and live examples only exist for entries near the
// visible part of the list (one IntersectionObserver); hiding the panel disposes them all.
// A change to the library redraws only the entries that changed, once per frame.

import type { AttachHandle, ComponentHandle, ComponentInfo, ComponentsApi, Disposable, PanelContext, PluginsApi } from '../../plugins/api'
import { clip, dataJson, eventRows, exampleProps, matchesQuery, missingFunctions, propDefault, propType, snippet } from '../describe'
import { h } from '../h'
import { frame } from '../shared'
import { entrySignature, groupComponents, schemeCss, schemeSets, WIDTHS, type Group, type Scheme } from './model'

/** How far outside the visible part of the list an example is made (and kept). */
const NEAR = '600px 0px'
/** Without an IntersectionObserver (tests, old engines), at most this many examples are made. */
const MAX_EAGER = 40
const COPIED_MS = 1500

export interface GalleryDeps {
  components: Pick<ComponentsApi, 'create' | 'attach' | 'list' | 'onDidChange'>
  plugins: Pick<PluginsApi, 'list' | 'onDidChange'>
  /** Adds the panel's CSS to the window (the plugin's `api.styles.add`). */
  addStyle(css: string): Disposable
  /** tokens.css, for the light and dark switch. */
  tokensCss: string
  /** The window's own unless given (tests); null makes examples straight away. */
  IntersectionObserver?: typeof IntersectionObserver | null
  copy?(text: string): Promise<void>
}

interface Entry {
  info: ComponentInfo
  sig: string
  el: HTMLElement
  /** Where the live example goes; null for a component that is off. */
  stage: HTMLElement | null
  /** The last event the example fired, as text. */
  event: HTMLElement
  example: ComponentHandle | AttachHandle | null
  copy: HTMLButtonElement | null
}

interface GroupView {
  el: HTMLElement
  title: HTMLElement
  note: HTMLElement
  items: HTMLElement
  group: Group
}

/** Replace `parent`'s children only if they aren't already these, in this order (moving resets scrolling and focus). */
function placeChildren(parent: HTMLElement, kids: HTMLElement[]) {
  const now = parent.children
  if (now.length === kids.length && kids.every((k, i) => now[i] === k)) return
  parent.replaceChildren(...kids)
}

const CSS = `
.tk-gal { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.tk-gal-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; padding: 8px 10px; border-bottom: 1px solid var(--tk-border); }
.tk-gal-filter { flex: 1 1 140px; min-width: 0; }
.tk-gal-control { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.tk-gal-count { color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); white-space: nowrap; }
.tk-gal-list { flex: 1; min-height: 0; overflow: auto; padding: 4px 10px 16px; }
.tk-gal-group { margin-top: 10px; }
.tk-gal-group-title { margin: 6px 0 2px; font-size: calc(13px * var(--tk-text-scale)); font-weight: 600; overflow-wrap: anywhere; }
.tk-gal-note { margin: 0 0 6px; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.tk-gal-note:empty { display: none; }
.tk-gal-entry { display: flex; flex-direction: column; gap: 6px; min-width: 0; margin: 8px 0; padding: 10px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); }
.tk-gal-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; min-width: 0; }
.tk-gal-id { font-family: var(--tk-font-mono); font-size: calc(13px * var(--tk-text-scale)); font-weight: 600; overflow-wrap: anywhere; }
.tk-gal-meta { color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.tk-gal-status { padding: 0 6px; border-radius: var(--tk-radius-control); background: color-mix(in srgb, var(--tk-warn) 18%, transparent); color: var(--tk-text); font-size: calc(11px * var(--tk-text-scale)); }
.tk-gal-status[data-status='broken'] { background: color-mix(in srgb, var(--tk-danger) 18%, transparent); }
.tk-gal-docs, .tk-gal-problem { margin: 0; overflow-wrap: anywhere; }
.tk-gal-problem { color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.tk-gal-scroll { min-width: 0; overflow-x: auto; }
.tk-gal-stage { box-sizing: border-box; width: var(--tk-gal-width, 100%); min-height: 32px; padding: 12px; border: 1px dashed var(--tk-border); border-radius: var(--tk-radius-control); background: var(--tk-bg); color: var(--tk-text); }
.tk-gal-wait { color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.tk-gal-demo { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
.tk-gal-event { margin: 0; color: var(--tk-text-muted); font-family: var(--tk-font-mono); font-size: calc(11px * var(--tk-text-scale)); overflow-wrap: anywhere; }
.tk-gal-event:empty { display: none; }
.tk-gal-more > summary { cursor: pointer; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.tk-gal-more[open] > summary { margin-bottom: 6px; }
.tk-gal-table { border-collapse: collapse; min-width: 100%; font-size: calc(12px * var(--tk-text-scale)); }
.tk-gal-table th, .tk-gal-table td { padding: 3px 8px 3px 0; border-bottom: 1px solid var(--tk-border); text-align: left; vertical-align: top; }
.tk-gal-table th { color: var(--tk-text-muted); font-weight: 500; white-space: nowrap; }
.tk-gal-table code, .tk-gal-refs code { font-family: var(--tk-font-mono); }
.tk-gal-sub { margin: 8px 0 2px; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); font-weight: 600; }
.tk-gal-refs { margin: 0; padding-left: 18px; font-size: calc(12px * var(--tk-text-scale)); overflow-wrap: anywhere; }
.tk-gal-code-row { display: flex; align-items: flex-start; gap: 6px; min-width: 0; }
.tk-gal-code { flex: 1; min-width: 0; margin: 0; padding: 6px 8px; overflow-x: auto; border-radius: var(--tk-radius-control); background: var(--tk-code-bg); font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); }
.tk-gal-copy { flex: none; min-height: 24px; padding: 0 10px; font-size: calc(12px * var(--tk-text-scale)); }
.tk-gal-empty { margin: 16px 0; color: var(--tk-text-muted); text-align: center; }
`

/** What a required function prop is given in an example: an item's own text, or nothing. */
function standIn(...args: unknown[]): string | null {
  const first = args[0]
  return first instanceof Element ? first.textContent?.trim() || 'This item' : null
}

export class Gallery {
  readonly root: HTMLElement
  private bar: HTMLElement
  private list: HTMLElement
  private filter: HTMLInputElement
  private count: HTMLElement
  private empty: HTMLElement
  private entries = new Map<string, Entry>()
  private byStage = new Map<Element, Entry>()
  private groups = new Map<string, GroupView>()
  private controls: ComponentHandle[] = []
  private subscriptions: Disposable[] = []
  private events = new Set<string>()
  private abort = new AbortController()
  private observer: IntersectionObserver | null = null
  private style: Disposable | null = null
  private cancelFrame: (() => void) | null = null
  private copyTimer: ReturnType<typeof setTimeout> | null = null
  private awake = false
  private built = false
  private dirty = false
  private disposed = false

  constructor(
    private deps: GalleryDeps,
    ctx: Pick<PanelContext, 'visible' | 'onDidChangeVisibility'>,
  ) {
    const signal = this.abort.signal
    this.filter = h('input.tk-input.tk-gal-filter', { type: 'search', placeholder: 'Filter components', 'aria-label': 'Filter components', spellcheck: 'false' }) as HTMLInputElement
    this.count = h('span.tk-gal-count', { 'aria-live': 'polite' })
    const width = deps.components.create('tk-segmented', {
      options: WIDTHS.map((w) => ({ value: w.value, label: w.label, title: w.px ? `Examples ${w.px} pixels wide` : 'Examples as wide as the panel' })),
      value: 'fill',
      size: 's',
      label: 'Width of the examples',
      onChange: (value: string) => this.setWidth(value),
    })
    const scheme = deps.components.create('tk-segmented', {
      options: [
        { value: 'theme', label: 'Theme', title: "The examples in the theme's colors" },
        { value: 'light', label: 'Light', title: "Tinkr's light colors" },
        { value: 'dark', label: 'Dark', title: "Tinkr's dark colors" },
      ],
      value: 'theme',
      size: 's',
      label: 'Colors of the examples',
      onChange: (value: string) => this.setScheme(value as Scheme),
    })
    this.controls.push(width, scheme)
    this.bar = h('div.tk-gal-bar', null, this.filter, h('span.tk-gal-control', null, 'Width', width.el), h('span.tk-gal-control', null, 'Colors', scheme.el), this.count)
    this.empty = h('p.tk-gal-empty', { text: 'No components match.', hidden: true })
    this.list = h('div.tk-gal-list', { role: 'region', 'aria-label': 'Components' })
    this.root = h('div.tk-gal', { 'data-tk-gal-scheme': 'theme' }, this.bar, this.list)

    this.filter.addEventListener('input', () => this.schedule(), { signal })
    this.root.addEventListener('click', (e) => this.onClick(e), { signal })

    this.subscriptions.push(
      deps.components.onDidChange(() => this.changed()),
      deps.plugins.onDidChange(() => this.changed()),
      ctx.onDidChangeVisibility((visible) => (visible ? this.wake() : this.sleep())),
    )
    if (ctx.visible) this.wake()
  }

  /** The panel came on screen: build or catch up, then make the examples near the view. */
  private wake() {
    if (this.disposed || this.awake) return
    this.awake = true
    this.style ??= this.deps.addStyle(`${CSS}\n${schemeRules(this.deps.tokensCss)}`)
    if (!this.built || this.dirty) this.refresh()
    else this.observeAll()
  }

  /** Off screen (hidden, or another tab in front): no examples, no observer. */
  private sleep() {
    if (!this.awake) return
    this.awake = false
    this.cancelFrame?.()
    this.cancelFrame = null
    this.observer?.disconnect()
    this.observer = null
    for (const entry of this.entries.values()) this.disposeExample(entry)
  }

  /** The library or a plugin changed. */
  private changed() {
    if (this.disposed) return
    this.dirty = true
    if (this.awake) this.schedule()
  }

  /** Redraw (or filter) on the next frame, once however many changes come in. */
  private schedule() {
    if (this.disposed || !this.awake) return
    this.cancelFrame = frame(this.onFrame)
  }

  private onFrame = () => {
    this.cancelFrame = null
    if (this.disposed || !this.awake) return
    if (this.dirty || !this.built) this.refresh()
    else this.applyFilter()
  }

  // ---- building -------------------------------------------------------------------

  /** Bring the list up to date with the library, rebuilding only entries that changed. */
  refresh() {
    if (this.disposed) return
    this.dirty = false
    this.built = true
    let infos: ComponentInfo[] = []
    try {
      infos = this.deps.components.list()
    } catch (e) {
      console.error('Components panel: the list failed:', e)
    }
    const groups = groupComponents(infos, this.deps.plugins.list())
    const seen = new Set<string>()
    const groupEls: HTMLElement[] = []
    for (const group of groups) {
      const view = this.groupView(group)
      const kids: HTMLElement[] = []
      for (const info of group.items) {
        seen.add(info.id)
        const sig = entrySignature(info)
        let entry = this.entries.get(info.id)
        if (entry && entry.sig !== sig) {
          this.drop(entry)
          entry = undefined
        }
        if (!entry) {
          entry = this.buildEntry(info, sig)
          this.entries.set(info.id, entry)
          // Watched from observeAll below, once the list is in place.
          if (entry.stage) this.byStage.set(entry.stage, entry)
        }
        kids.push(entry.el)
      }
      placeChildren(view.items, kids)
      groupEls.push(view.el)
    }
    for (const entry of [...this.entries.values()]) if (!seen.has(entry.info.id)) this.drop(entry)
    for (const [provider, view] of [...this.groups]) {
      if (!groups.some((g) => g.provider === provider)) {
        view.el.remove()
        this.groups.delete(provider)
      }
    }
    placeChildren(this.list, [...groupEls, this.empty])
    this.listenToEvents(infos)
    this.applyFilter()
    if (this.awake) this.observeAll()
  }

  private groupView(group: Group): GroupView {
    let view = this.groups.get(group.provider)
    if (!view) {
      const title = h('h3.tk-gal-group-title')
      const note = h('p.tk-gal-note')
      const items = h('div.tk-gal-items')
      view = { el: h('section.tk-gal-group', null, title, note, items), title, note, items, group }
      this.groups.set(group.provider, view)
    }
    view.group = group
    view.title.textContent = group.title
    view.note.textContent = group.note
    return view
  }

  private buildEntry(info: ComponentInfo, sig: string): Entry {
    const kind = info.kind === 'behavior' ? 'attach' : 'element'
    const meta = [info.version, kind, ...(info.extends ? [`extends ${info.extends}`] : [])].filter(Boolean).join(' · ')
    const head = h(
      'div.tk-gal-head',
      null,
      h('code.tk-gal-id', { text: info.id }),
      h('span.tk-gal-meta', { text: meta }),
      info.status === 'ready' ? null : h('span.tk-gal-status', { text: info.status, 'data-status': info.status }),
    )
    const el = h('article.tk-gal-entry', { 'data-tk-gal-id': info.id, 'aria-label': info.id }, head)
    if (info.docs && info.status !== 'off') el.append(h('p.tk-gal-docs', { text: info.docs }))
    if (info.status === 'off') el.append(h('p.tk-gal-problem', { text: info.docs || `Provided by plugin "${info.provider}", which isn't running.` }))
    if (info.status === 'broken') el.append(h('p.tk-gal-problem', { text: `It can't be drawn: ${info.problem ?? 'what it builds on is missing'}.` }))
    const event = h('p.tk-gal-event', { 'aria-live': 'polite' })
    if (info.status === 'off') return { info, sig, el, stage: null, event, example: null, copy: null }

    const stage = h('div.tk-gal-stage', null, h('span.tk-gal-wait', { text: 'The example appears here.' }))
    el.append(h('div.tk-gal-scroll', null, stage), event, this.reference(info))
    const copy = h('button.tk-button.tk-gal-copy', { type: 'button', text: 'Copy', 'data-tk-gal-copy': info.id, 'aria-label': `Copy the code for ${info.id}` }) as HTMLButtonElement
    el.append(h('div.tk-gal-code-row', null, h('pre.tk-gal-code', null, h('code', { text: snippet(info) })), copy))
    return { info, sig, el, stage, event, example: null, copy }
  }

  /** Props, events, parts and tokens, folded away under one line. */
  private reference(info: ComponentInfo): HTMLElement {
    const props = Object.entries(info.props)
    const events = eventRows(info.events)
    const parts = Object.entries(info.parts)
    const tokens = Object.entries(info.tokens)
    const counts = [`${props.length} props`, `${events.length} events`, `${parts.length} parts`, `${tokens.length} tokens`]
    const more = h('details.tk-gal-more', null, h('summary', { text: counts.join(', ') }))
    if (props.length) {
      const rows = props.map(([name, spec]) =>
        h('tr', null, h('td', null, h('code', { text: name })), h('td', { text: propType(spec) }), h('td', { text: propDefault(spec) }), h('td', { text: spec.required ? 'yes' : '' }), h('td', { text: spec.description ?? '' })),
      )
      const head = h('tr', null, ...['Name', 'Type', 'Default', 'Required', 'Description'].map((t) => h('th', { text: t, scope: 'col' })))
      more.append(h('div.tk-gal-sub', { text: 'Props' }), h('div.tk-gal-scroll', null, h('table.tk-gal-table', null, h('thead', null, head), h('tbody', null, ...rows))))
    }
    const refs = (title: string, items: HTMLElement[]) => (items.length ? [h('div.tk-gal-sub', { text: title }), h('ul.tk-gal-refs', null, ...items)] : [])
    more.append(
      ...refs('Events', events.map((e) => h('li', null, h('code', { text: e.prop }), ' prop, and ', h('code', { text: e.dom }), ' on the element'))),
      ...refs('Parts', parts.map(([piece, what]) => h('li', null, h('code', { text: piece === 'root' ? `component.${info.id}` : `component.${info.id}.${piece}` }), `: ${what}`))),
      ...refs('Tokens', tokens.map(([name, what]) => h('li', null, h('code', { text: name }), `: ${what}`))),
    )
    return more
  }

  private drop(entry: Entry) {
    this.disposeExample(entry)
    if (entry.stage) {
      this.observer?.unobserve(entry.stage)
      this.byStage.delete(entry.stage)
    }
    entry.el.remove()
    this.entries.delete(entry.info.id)
  }

  // ---- live examples --------------------------------------------------------------

  /** Watch the stages, making examples near the view; without an observer, make the first ones now. */
  private observeAll() {
    const IO = this.deps.IntersectionObserver === undefined ? globalThis.IntersectionObserver : this.deps.IntersectionObserver
    if (!IO) {
      let made = 0
      for (const entry of this.entries.values()) {
        if (!entry.stage || entry.el.hidden) this.disposeExample(entry)
        else if (made < MAX_EAGER) {
          this.showExample(entry)
          made++
        }
      }
      return
    }
    if (!this.observer) {
      this.observer = new IO((records) => {
        for (const r of records) {
          const entry = this.byStage.get(r.target)
          if (!entry) continue
          if (r.isIntersecting) this.showExample(entry)
          else this.disposeExample(entry)
        }
      }, { root: this.list, rootMargin: NEAR })
    }
    for (const stage of this.byStage.keys()) this.observer.observe(stage)
  }

  private showExample(entry: Entry) {
    if (entry.example || !entry.stage || this.disposed || !this.awake) return
    const { info } = entry
    const props = exampleProps(info.example)
    // An example is data, so a required function (a hover card's `resolve`...) gets a stand-in.
    for (const [name] of missingFunctions(info.props, props)) props[name] = standIn
    try {
      if (info.kind === 'behavior') {
        // Something for the behaviour to work on: a few plain items in a box. They carry
        // data-tk-hover, which is where Tinkr's hover cards look by default.
        const item = (label: string, i: number) => h('button.tk-button', { type: 'button', text: label, 'data-value': String(i + 1), 'data-tk-hover': '' })
        const demo = h('div.tk-gal-demo', { 'data-tk-gal-demo': '' }, ...['One', 'Two', 'Three'].map(item))
        entry.stage.replaceChildren(demo)
        entry.example = this.deps.components.attach(info.id, demo, props)
      } else {
        const made = this.deps.components.create(info.id, props)
        entry.stage.replaceChildren(made.el)
        entry.example = made
      }
    } catch (e) {
      entry.stage.replaceChildren(h('span.tk-gal-wait', { text: `The example couldn't be made: ${e instanceof Error ? e.message : String(e)}` }))
    }
  }

  private disposeExample(entry: Entry) {
    if (!entry.example) return
    const made = entry.example
    entry.example = null
    try {
      made.dispose()
    } catch (e) {
      console.error(`Components panel: disposing ${entry.info.id} failed:`, e)
    }
    entry.stage?.replaceChildren(h('span.tk-gal-wait', { text: 'The example appears here.' }))
    entry.event.textContent = ''
  }

  /** One listener on the list per event name any component fires (`tk-change`...), to show the last one. */
  private listenToEvents(infos: ComponentInfo[]) {
    for (const info of infos) {
      for (const name of info.events) {
        if (this.events.has(name)) continue
        this.events.add(name)
        this.list.addEventListener(`tk-${name}`, (e) => this.onExampleEvent(name, e as CustomEvent), { signal: this.abort.signal })
      }
    }
  }

  private onExampleEvent(name: string, e: CustomEvent) {
    const target = e.target instanceof Element ? e.target.closest<HTMLElement>('.tk-gal-entry') : null
    const entry = target ? this.entries.get(target.dataset.tkGalId ?? '') : undefined
    if (!entry) return
    const detail = e.detail === undefined ? '' : ` ${clip(dataJson(e.detail) ?? String(e.detail), 160)}`
    entry.event.textContent = `tk-${name}${detail}`
  }

  // ---- the bar --------------------------------------------------------------------

  private applyFilter() {
    const query = this.filter.value
    let shown = 0
    for (const view of this.groups.values()) {
      let any = false
      for (const info of view.group.items) {
        const entry = this.entries.get(info.id)
        if (!entry) continue
        const match = matchesQuery(info, query, view.group.title)
        entry.el.hidden = !match
        if (match) {
          any = true
          shown++
        }
      }
      view.el.hidden = !any
    }
    const total = this.entries.size
    this.empty.hidden = shown > 0
    this.empty.textContent = total ? 'No components match.' : 'No components yet.'
    this.count.textContent = shown === total ? `${total} component${total === 1 ? '' : 's'}` : `${shown} of ${total}`
  }

  private setWidth(value: string) {
    const width = WIDTHS.find((w) => w.value === value)
    if (width?.px) this.list.style.setProperty('--tk-gal-width', `${width.px}px`)
    else this.list.style.removeProperty('--tk-gal-width')
  }

  private setScheme(scheme: Scheme) {
    this.root.setAttribute('data-tk-gal-scheme', scheme)
  }

  private onClick(e: Event) {
    const button = e.target instanceof Element ? e.target.closest<HTMLButtonElement>('[data-tk-gal-copy]') : null
    if (!button || !this.root.contains(button)) return
    const entry = this.entries.get(button.dataset.tkGalCopy ?? '')
    if (!entry) return
    const text = snippet(entry.info)
    const copy = this.deps.copy ?? ((t: string) => navigator.clipboard.writeText(t))
    const said = (label: string) => {
      button.textContent = label
      if (this.copyTimer) clearTimeout(this.copyTimer)
      this.copyTimer = setTimeout(() => {
        this.copyTimer = null
        button.textContent = 'Copy'
      }, COPIED_MS)
    }
    try {
      copy(text).then(
        () => said('Copied'),
        () => said("Couldn't copy"),
      )
    } catch {
      said("Couldn't copy")
    }
  }

  /** Everything goes: examples, the switches, listeners, the observer and the stylesheet. */
  dispose() {
    if (this.disposed) return
    this.sleep()
    this.disposed = true
    this.abort.abort()
    for (const sub of this.subscriptions.splice(0)) sub.dispose()
    for (const control of this.controls.splice(0)) control.dispose()
    if (this.copyTimer) clearTimeout(this.copyTimer)
    this.style?.dispose()
    this.style = null
    this.entries.clear()
    this.byStage.clear()
    this.groups.clear()
    this.root.remove()
  }
}

/** The light and dark rules for the example wrappers, worked out once. */
let schemeText: string | null = null
function schemeRules(tokensCss: string): string {
  if (schemeText === null) {
    const sets = schemeSets(tokensCss)
    schemeText = [schemeCss(".tk-gal[data-tk-gal-scheme='light'] .tk-gal-stage", 'light', sets.light), schemeCss(".tk-gal[data-tk-gal-scheme='dark'] .tk-gal-stage", 'dark', sets.dark)].join('\n')
  }
  return schemeText
}
