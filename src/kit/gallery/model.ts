// What the Components panel shows, worked out without a page: components grouped by who
// provides them, the filter, the light and dark token sets, and when an entry has to be
// drawn again. The panel itself is view.ts.

import type { ComponentInfo, PluginInfo, PluginState } from '../../plugins/api'
import { dataJson } from '../describe'

/** The provider name of Tinkr's own components. */
const TINKR = 'tk'

export interface Group {
  /** "tk", or the plugin's name. */
  provider: string
  title: string
  /** Said under the title: why a plugin's components can't be shown. */
  note: string
  items: ComponentInfo[]
}

const STATE_NOTES: Partial<Record<PluginState, string>> = {
  disabled: 'This plugin is turned off. Turn it on in the Plugins panel to use its components.',
  error: 'This plugin failed to load: see the Console.',
  blocked: "This plugin can't start: a plugin it needs isn't running.",
  paused: 'This plugin is paused by safe mode.',
  'awaiting-approval': 'This plugin is waiting for your approval.',
  loading: 'This plugin is still loading.',
}

/** Tinkr's first, then each plugin by its display name. */
export function groupComponents(infos: ComponentInfo[], plugins: Pick<PluginInfo, 'name' | 'displayName' | 'state'>[]): Group[] {
  const byName = new Map(plugins.map((p) => [p.name, p]))
  const groups = new Map<string, Group>()
  for (const info of infos) {
    let group = groups.get(info.provider)
    if (!group) {
      const plugin = byName.get(info.provider)
      // The plugin's folder name too, when its display name is more than a change of case.
      const named = plugin && plugin.displayName.toLowerCase() !== plugin.name.toLowerCase()
      const title = info.provider === TINKR ? 'Tinkr' : named ? `${plugin.displayName} (${plugin.name})` : (plugin?.displayName ?? info.provider)
      group = { provider: info.provider, title, note: plugin ? (STATE_NOTES[plugin.state] ?? '') : '', items: [] }
      groups.set(info.provider, group)
    }
    group.items.push(info)
  }
  const list = [...groups.values()]
  for (const g of list) g.items.sort((a, b) => a.id.localeCompare(b.id))
  return list.sort((a, b) => (a.provider === TINKR ? -1 : b.provider === TINKR ? 1 : a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })))
}

/**
 * What the entry shows, as one string: it's drawn again only when this changes. A plugin
 * reloading with the same component keeps its entry (its live example rebuilds itself).
 */
export function entrySignature(info: ComponentInfo): string {
  return dataJson([info.version, info.provider, info.status, info.problem ?? '', info.kind, info.docs, info.display, info.props, info.events, info.parts, info.tokens, info.example, info.extends]) ?? info.id
}

/** The widths the examples can be set to, in pixels; null fills the panel. */
export const WIDTHS: { value: string; label: string; px: number | null }[] = [
  { value: '200', label: '200', px: 200 },
  { value: '400', label: '400', px: 400 },
  { value: '800', label: '800', px: 800 },
  { value: 'fill', label: 'Fill', px: null },
]

export type Scheme = 'theme' | 'light' | 'dark'

/** The block of CSS that starts with `selector`, or ''. */
function block(css: string, selector: string): string {
  const start = css.indexOf(selector)
  if (start < 0) return ''
  const open = css.indexOf('{', start)
  const close = css.indexOf('}', open)
  return open < 0 || close < 0 ? '' : css.slice(open + 1, close)
}

/** `--tk-name: value;` declarations of a block, in order. */
function declarations(text: string): Map<string, string> {
  const out = new Map<string, string>()
  // Comments could hold something that looks like a declaration.
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const m of clean.matchAll(/(--tk-[a-z0-9-]+)\s*:\s*([^;]+);/g)) out.set(m[1]!, m[2]!.trim())
  return out
}

/**
 * Tinkr's light and dark colors from tokens.css, for showing the examples in either
 * scheme under any theme. The tokens are set on <html> only, so a `data-tk-scheme` on an
 * element inside wouldn't change them; setting the same variables on the example's
 * wrapper does. Only what the light set changes is taken (colors), so the theme's shapes
 * and sizes still apply.
 *
 * Tokens made from others (`--tk-send-bg: var(--tk-accent)`) are worked out where they're
 * declared, on <html>, so they're declared again on the wrapper to follow its colors.
 */
export function schemeSets(css: string): { light: Map<string, string>; dark: Map<string, string> } {
  const light = declarations(block(css, ":root[data-tk-scheme='light']"))
  const base = declarations(block(css, ':root {'))
  const dark = new Map<string, string>()
  for (const name of light.keys()) {
    const value = base.get(name)
    if (value !== undefined) dark.set(name, value)
  }
  // A name the base set doesn't have can't be put back for dark, so leave it out of both.
  for (const name of [...light.keys()]) if (!dark.has(name)) light.delete(name)
  for (const [name, value] of base) {
    if (light.has(name) || !value.includes('var(--tk-')) continue
    light.set(name, value)
    dark.set(name, value)
  }
  return { light, dark }
}

/** CSS that gives `selector` the scheme's colors (`color-scheme` too, for scrollbars and fields). */
export function schemeCss(selector: string, scheme: 'light' | 'dark', tokens: Map<string, string>): string {
  const lines = [...tokens].map(([name, value]) => `  ${name}: ${value};`)
  return `${selector} {\n  color-scheme: ${scheme};\n${lines.join('\n')}\n}`
}
