// `api.skins`, the part of the plugin API that offers and picks skins
// (docs/design/skins-3.1.0.md §8.1). It checks what a plugin hands over, turns it into a
// SkinDef for the registry, and runs the structural checks on request. The plugin host
// (plugins/host.ts) gives it the plugin's name, permissions and how to undo things.

import type { RemoteHosts } from '../../theme/remote'
import type { Disposable, Permission, Skin, SkinContextApi, SkinInfo, SkinProblemInfo, SkinTargetInfo, SkinsApi } from '../../plugins/api'
import { createBinder } from '../model/bundle'
import { colorDeclarations, isColorSkin } from './colors'
import { major, type Shape } from './contract'
import { skinCss, templateSkin } from './define'
import { hostSkin } from './host'
import { DEFAULT_SKIN, SkinRegistry } from './registry'
import type { SkinDef } from './types'

/** "card:*" (every reply card) or "card:chart" (one kind): targets with no contract, colours only. */
export const CARD_TARGET = /^card:(\*|[a-z][a-z0-9-]{0,39})$/
const NAME = /^[a-z][a-z0-9-]{0,39}$/
const COLOR_FIELDS = ['colors', 'font', 'scheme'] as const
const LABEL_MAX = 40

export interface SkinsApiOptions {
  plugin: string
  registry: SkinRegistry
  /** Whether the plugin has a permission (built-ins have them all). */
  has(permission: Permission): boolean
  /** Remember something to undo when the plugin unloads. */
  register(make: () => Disposable): Disposable
  /** A subscription: `subscribe` returns what ends it. */
  listen(subscribe: () => () => void): Disposable
  /** Turns url("./file") in CSS into the plugin's file URLs. */
  url?(css: string): string
  /** The user's choice for a target (appearance.skins), as Appearance would set it. */
  choose(target: string, id: string): void
  log(level: 'info' | 'warn', message: string): void
}

/** What kind of skin a SkinDef is. */
export const skinKind = (def: SkinDef): SkinInfo['kind'] => (def.template ? 'template' : def.mount ? 'code' : 'colors')

/** A plugin's skin as the registry's. Throws, saying what is wrong. */
export function toSkinDef(skin: Skin, o: Pick<SkinsApiOptions, 'plugin' | 'registry' | 'has' | 'url'> & { provider?: string; hosts?: RemoteHosts }): SkinDef {
  if (!skin || typeof skin !== 'object') throw new Error('api.skins.register takes { target, name, … }')
  const label = typeof skin.label === 'string' ? skin.label.trim() : skin.label
  if (label !== undefined && (typeof label !== 'string' || !label || label.length > LABEL_MAX)) throw new Error(`skin ${o.plugin}.${String(skin.name)}: label is a name of 1 to ${LABEL_MAX} characters`)
  const def = defOf(skin, o)
  return label ? { ...def, label } : def
}

function defOf(skin: Skin, o: Pick<SkinsApiOptions, 'plugin' | 'registry' | 'has' | 'url'> & { provider?: string; hosts?: RemoteHosts }): SkinDef {
  const { target, name } = skin
  if (typeof target !== 'string') throw new Error('a skin needs a target ("tk-segmented", "view:titlebar", "card:*"…)')
  if (typeof name !== 'string' || !NAME.test(name)) throw new Error(`"${String(name)}" can't name a skin: use lowercase letters, digits and "-"`)
  const id = `${o.plugin}.${name}`
  const provider = o.provider ?? `plugin ${o.plugin}`
  const colorOnly = COLOR_FIELDS.some((k) => skin[k] !== undefined)
  const kinds = [skin.template !== undefined, skin.mount !== undefined, colorOnly].filter(Boolean).length
  if (kinds !== 1) throw new Error(`skin ${id}: give exactly one of template, mount, or colours (colors, font, scheme)`)
  if (skin.css !== undefined && typeof skin.css !== 'string') throw new Error(`skin ${id}: css is text`)
  if (skin.variants !== undefined && (!Array.isArray(skin.variants) || skin.variants.some((v) => typeof v !== 'string'))) throw new Error(`skin ${id}: variants is a list of names`)
  const variants = skin.variants ? [...skin.variants] : undefined

  if (CARD_TARGET.test(target)) {
    if (!colorOnly) throw new Error(`skin ${id}: a reply card's skin is colours only (colors, font, scheme, css)`)
    colorDeclarations(skin)
    return { id, target, provider, colors: skin.colors && { ...skin.colors } as Record<string, string>, font: skin.font, scheme: skin.scheme, css: skin.css }
  }
  const t = o.registry.target(target)
  if (!t) throw new Error(`Tinkr has no skin target "${target}": api.skins.targets() lists them`)
  const isProtected = !!t.contract.protected
  const css = skinCss({ id, target, css: skin.css, url: o.url, hosts: o.hosts })

  if (colorOnly) {
    colorDeclarations(skin)
    return { ...css, id, target, provider, variants, colors: skin.colors && { ...skin.colors } as Record<string, string>, font: skin.font, scheme: skin.scheme }
  }
  if (typeof skin.contract !== 'string' || !/^\d+(\.\d+)?$/.test(skin.contract)) throw new Error(`skin ${id}: say which contract it was written for ("contract": "${major(t.contract.version)}")`)
  if (skin.base && isProtected) throw new Error(`skin ${id}: ${target} can't draw Tinkr's look inside a skin (base)`)
  if (skin.template !== undefined) {
    if (typeof skin.template !== 'string') throw new Error(`skin ${id}: template is text`)
    return { ...templateSkin(o.registry, { id, target, provider, contract: skin.contract, template: skin.template, file: `${name} (${target})`, base: skin.base, variants }), ...css }
  }
  if (typeof skin.mount !== 'function') throw new Error(`skin ${id}: mount is a function`)
  if (!o.has('skins')) throw new Error(`api.skins.register with mount needs "skins" in the "permissions" list of ${o.plugin}/plugin.json`)
  if (isProtected && !o.has('skins:prompts')) throw new Error(`a skin for ${target} with mount needs "skins:prompts" in the "permissions" list of ${o.plugin}/plugin.json`)
  const mount = skin.mount
  return { ...css, id, target, provider, contract: skin.contract, base: skin.base, variants, mount: (host, vm, ctx) => mount(host, vm, ctx as unknown as SkinContextApi) as never }
}

/** A VM shape as JSON Schema, for `targets()`. */
export function shapeSchema(shape: Shape): Record<string, unknown> {
  const maybe = (schema: Record<string, unknown>, nullable?: boolean) => (nullable ? { anyOf: [schema, { type: 'null' }] } : schema)
  switch (shape.kind) {
    case 'string':
      return maybe({ type: 'string' }, shape.nullable)
    case 'number':
      return { type: 'number' }
    case 'boolean':
      return { type: 'boolean' }
    case 'enum':
      return { enum: [...shape.values, ...(shape.nullable ? [null] : [])] }
    case 'icon':
      return maybe({ type: 'object', description: 'An icon: draw it with <tk-icon tk-bind="…"> or ctx.icon' }, shape.nullable)
    case 'bundle':
      return {
        type: 'object',
        description: `A bundle: put it on one element with tk-bind (or ctx.bind). Needs ${shape.needs === 'any' ? 'any element' : shape.needs === 'button' ? 'a <button>' : `a ${shape.needs} element`}${shape.required === false ? '; optional' : ''}${shape.action ? "; Tinkr writes its word" : ''}.`,
        properties: { key: { type: 'string' } },
      }
    case 'list':
      return { type: 'array', items: shapeSchema(shape.of) }
    case 'object':
      return maybe({
        type: 'object',
        properties: Object.fromEntries(Object.entries(shape.fields).map(([k, f]) => [k, shapeSchema(f)])),
        required: Object.keys(shape.fields),
      }, shape.nullable)
  }
}

/** Every skin offered, and whether each draws its target now. */
export function listSkins(registry: SkinRegistry): SkinInfo[] {
  const out: SkinInfo[] = []
  for (const target of registry.targetIds()) {
    const active = registry.resolve(target).def.id
    out.push({ id: DEFAULT_SKIN, target, provider: 'tinkr', kind: skinKind(registry.target(target)!.defaultSkin), active: active === DEFAULT_SKIN })
    for (const id of registry.skinIds(target)) {
      const def = registry.skin(target, id)!
      out.push({ id, target, provider: def.provider, ...(def.label ? { label: def.label } : {}), kind: skinKind(def), active: active === id })
    }
  }
  for (const def of registry.allSkins()) {
    if (!CARD_TARGET.test(def.target)) continue
    out.push({ id: def.id, target: def.target, provider: def.provider, ...(def.label ? { label: def.label } : {}), kind: 'colors', active: registry.resolveOpen([def.target])?.id === def.id })
  }
  return out
}

export function listTargets(registry: SkinRegistry): SkinTargetInfo[] {
  return registry.targetIds().map((id) => {
    const c = registry.target(id)!.contract
    return {
      target: id,
      version: c.version,
      experimental: major(c.version) === '0',
      protected: !!c.protected,
      vm: shapeSchema(c.vm),
      ports: [...(c.ports ?? [])],
      optionalPorts: [...(c.optionalPorts ?? [])],
      example: c.example,
    }
  })
}

/**
 * The structural checks for one skin on every fixture of its target, drawn off the page
 * with a registry of its own (so nothing on screen changes and no strike is counted).
 */
export function checkSkinDef(registry: SkinRegistry, def: SkinDef): SkinProblemInfo[] {
  if (isColorSkin(def) || CARD_TARGET.test(def.target)) return []
  const target = registry.target(def.target)
  if (!target || typeof document === 'undefined') return []
  const own = new SkinRegistry({ log: () => {}, notify: () => {} })
  own.addTarget(target)
  own.register(def)
  const c = target.contract
  const problems: SkinProblemInfo[] = []
  ;[c.example, ...(c.fixtures ?? [])].forEach((vm, fixture) => {
    const abort = new AbortController()
    const ports: Record<string, HTMLElement> = {}
    for (const name of [...(c.ports ?? []), ...(c.optionalPorts ?? [])]) {
      const port = document.createElement('div')
      port.className = 'tk-port'
      port.setAttribute('data-tk-port', name)
      ports[name] = port
    }
    try {
      const host = hostSkin({ registry: own, target: def.target, vm: () => vm, binder: createBinder(), ports, signal: abort.signal, scoped: true, instance: def.id, trustDefault: false, offPage: true, frame: () => () => {} })
      const found = host.fallback ? [host.fallback] : host.check()
      for (const p of found) problems.push({ check: p.check, key: p.key, message: p.message, fixture })
    } catch (e) {
      problems.push({ check: 'threw', key: null, message: e instanceof Error ? e.message : String(e), fixture })
    } finally {
      abort.abort()
    }
  })
  return problems
}

export function createSkinsApi(o: SkinsApiOptions): SkinsApi {
  const { registry } = o
  return {
    register(skin) {
      return o.register(() => {
        const def = toSkinDef(skin, o)
        return { dispose: registry.register(def) }
      })
    },
    use(target, id) {
      if (!o.has('skins')) throw new Error(`api.skins.use needs "skins" in the "permissions" list of ${o.plugin}/plugin.json`)
      if (typeof target !== 'string' || (!registry.target(target) && !CARD_TARGET.test(target))) throw new Error(`Tinkr has no skin target "${String(target)}"`)
      if (typeof id !== 'string' || (id !== DEFAULT_SKIN && !registry.allSkins().some((d) => d.target === target && d.id === id))) {
        throw new Error(`no skin "${String(id)}" is offered for ${target}: api.skins.list() shows them`)
      }
      o.choose(target, id)
      o.log('info', `api.skins.use: ${target} is drawn with ${id}`)
    },
    list: () => listSkins(registry),
    targets: () => listTargets(registry),
    async check(id) {
      const defs = registry.allSkins().filter((d) => d.id === id)
      if (!defs.length) throw new Error(`no skin "${String(id)}" is offered: api.skins.list() shows them`)
      return defs.flatMap((d) => checkSkinDef(registry, d))
    },
    onDidChange: (listener) => o.listen(() => registry.onDidChange(() => listener())),
  }
}
