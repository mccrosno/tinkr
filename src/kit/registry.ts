// The component registry: which components exist, who provides them, and when that
// changes. No page code here (see runtime.ts for making instances), so it's tested
// without a DOM (test/kit.test.ts).
//
// Ids: Tinkr's own are `tk-<name>`; a plugin's are `<plugin>-<name>`. A hyphen is what a
// custom element's name needs, which is why it isn't the dot panels use. Because plugin
// names can hold hyphens too, two plugins could reach one id (`lutrosis` + `sim-heat` and
// `lutrosis-sim` + `heat`): the first registration owns it and a second throws.

import type { ComponentDefinition, ComponentInfo, Disposable, PropSpec } from '../plugins/api'
import { atLeast, isVersion } from '../plugins/version'
import { eventProp, schemaProblem } from './schema'

/** Words of lowercase letters and digits, joined by single hyphens. */
const WORDS = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
/** A whole id: at least two words (a custom element's name needs the hyphen). */
const ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/

/** The provider name of everything Tinkr itself registers. */
export const BUILT_IN = 'tk'

export interface Entry {
  id: string
  /** "tk" for Tinkr's own. */
  plugin: string
  def: ComponentDefinition
  /** Grows with every registration, so a replaced entry is noticed. */
  seq: number
}

/** An entry with whatever `extends` brings in, looked up now (a base may have been reloaded since). */
export interface Resolved {
  entry: Entry
  /** This entry first, then its base, and so on. */
  chain: Entry[]
  kind: 'element' | 'behavior'
  props: Record<string, PropSpec>
  events: string[]
  parts: Record<string, string>
  tokens: Record<string, string>
  /** `on<Event>` for each event. */
  eventProps: string[]
  /** Changes whenever anything in the chain was registered again. */
  signature: string
}

const MAX_CHAIN = 5

export function idFor(plugin: string, builtIn: boolean, name: string): string {
  if (typeof name !== 'string' || !WORDS.test(name)) throw new Error(`"${String(name)}" can't name a component: use lowercase letters and digits, with single "-" between words`)
  if (builtIn) return `${BUILT_IN}-${name}`
  if (plugin === BUILT_IN) throw new Error(`a plugin can't be called "${BUILT_IN}": its components would be taken for Tinkr's`)
  if (!WORDS.test(plugin)) throw new Error(`plugin "${plugin}" can't provide components: its name must be lowercase letters and digits with single "-" between words, because it becomes the start of the component's tag`)
  return `${plugin}-${name}`
}

export const isComponentId = (id: unknown): id is string => typeof id === 'string' && ID.test(id)

/** What's wrong with a definition, or null. */
export function definitionProblem(def: ComponentDefinition): string | null {
  if (!def || typeof def !== 'object') return 'a component definition is an object'
  if (typeof def.version !== 'string' || !isVersion(def.version)) return `version should look like "1.0.0", not ${JSON.stringify(def.version)}`
  const makers = [typeof def.create === 'function', typeof def.attach === 'function'].filter(Boolean).length
  if (makers === 0 && !def.extends) return 'give it either create (builds an element) or attach (adds behaviour to one that exists)'
  if (makers === 2) return 'give it create or attach, not both'
  if (def.extends !== undefined && !isComponentId(def.extends)) return `extends should name a component, such as "tk-table"`
  const problem = schemaProblem(def.props)
  if (problem) return problem
  for (const event of def.events ?? []) if (!WORDS.test(event)) return `event "${event}": use lowercase letters, digits and "-"`
  if (def.vmodel !== undefined) {
    const v = def.vmodel as { prop?: unknown; event?: unknown }
    if (!v || typeof v !== 'object' || typeof v.prop !== 'string' || typeof v.event !== 'string') return 'vmodel should be { prop, event }'
    if (!def.props?.[v.prop]) return `vmodel names the prop "${v.prop}", which isn't in props`
    if (!(def.events ?? []).includes(v.event)) return `vmodel names the event "${v.event}", which isn't in events`
  }
  if (def.display !== undefined && !['contents', 'block', 'inline'].includes(def.display)) return 'display should be contents, block or inline'
  if (def.css !== undefined && typeof def.css !== 'string') return 'css should be text'
  return null
}

export class ComponentRegistry {
  private entries = new Map<string, Entry>()
  private listeners = new Set<() => void>()
  private seq = 0

  get(id: string): Entry | undefined {
    return this.entries.get(id)
  }

  /** Is it there, and at least `minVersion`? */
  has(id: string, minVersion?: string): boolean {
    const entry = this.entries.get(id)
    return !!entry && (!minVersion || atLeast(entry.def.version, minVersion))
  }

  ids(): string[] {
    return [...this.entries.keys()]
  }

  all(): Entry[] {
    return [...this.entries.values()]
  }

  /** What `list()` shows for what is registered; a plugin's declared-but-off ones are added by the caller. */
  infos(): ComponentInfo[] {
    return this.all().map((e) => {
      const r = this.resolve(e.id)
      return 'problem' in r ? infoOf(e, null, r.problem) : infoOf(e, r)
    })
  }

  /** The entry with its bases merged in, or why that isn't possible (a base isn't there, a circle). */
  resolve(id: string): Resolved | { problem: string } {
    const chain: Entry[] = []
    let at: string | undefined = id
    while (at) {
      const entry = this.entries.get(at)
      if (!entry) return { problem: chain.length ? `it builds on ${at}, which nothing provides` : `nothing provides ${at}` }
      if (chain.includes(entry)) return { problem: `${at} builds on itself` }
      chain.push(entry)
      if (chain.length > MAX_CHAIN) return { problem: `builds on more than ${MAX_CHAIN} components` }
      at = entry.def.extends
    }
    // Bases first, so what a component declares wins.
    const bottomUp = [...chain].reverse()
    const events = [...new Set(bottomUp.flatMap((e) => e.def.events ?? []))]
    const root = chain.find((e) => e.def.create || e.def.attach)
    if (!root) return { problem: 'no component in its chain can build anything' }
    return {
      entry: chain[0]!,
      chain,
      kind: root.def.attach ? 'behavior' : 'element',
      props: Object.assign({}, ...bottomUp.map((e) => e.def.props ?? {})),
      events,
      parts: Object.assign({}, ...bottomUp.map((e) => e.def.parts ?? {})),
      tokens: Object.assign({}, ...bottomUp.map((e) => e.def.tokens ?? {})),
      eventProps: events.map(eventProp),
      signature: chain.map((e) => e.seq).join(','),
    }
  }

  onDidChange(listener: () => void): Disposable {
    this.listeners.add(listener)
    return { dispose: () => void this.listeners.delete(listener) }
  }

  private changed() {
    for (const listener of [...this.listeners]) {
      try {
        listener()
      } catch (e) {
        console.error('a component listener failed:', e)
      }
    }
  }

  /** Throws with a message for the plugin author. The returned handle removes it (only if it's still this entry). */
  register(plugin: string, builtIn: boolean, def: ComponentDefinition): Disposable & { entry: Entry } {
    const id = idFor(plugin, builtIn, def?.name)
    const bad = definitionProblem(def)
    if (bad) throw new Error(`component "${id}": ${bad}`)
    const owner = this.entries.get(id)
    if (owner) throw new Error(`component "${id}" is already provided by ${owner.plugin === plugin ? 'this plugin' : owner.plugin === BUILT_IN ? 'Tinkr' : `plugin "${owner.plugin}"`}`)
    const entry: Entry = { id, plugin: builtIn ? BUILT_IN : plugin, def, seq: ++this.seq }
    this.entries.set(id, entry)
    this.changed()
    return {
      entry,
      dispose: () => {
        if (this.entries.get(id) !== entry) return
        this.entries.delete(id)
        this.changed()
      },
    }
  }
}

export function infoOf(e: Entry, r: Resolved | null, problem?: string): ComponentInfo {
  return {
    id: e.id,
    version: e.def.version,
    provider: e.plugin,
    status: problem ? 'broken' : 'ready',
    ...(problem ? { problem } : {}),
    kind: r?.kind ?? 'element',
    docs: e.def.docs ?? '',
    display: e.def.display ?? 'contents',
    props: r?.props ?? e.def.props ?? {},
    events: r?.events ?? e.def.events ?? [],
    parts: r?.parts ?? e.def.parts ?? {},
    tokens: r?.tokens ?? e.def.tokens ?? {},
    example: e.def.example ?? null,
    extends: e.def.extends ?? null,
  }
}
