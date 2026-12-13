// Answers Claude's list_components: the shared component library (`api.components`) in
// text Claude can use while writing a plugin. It only reads, so it never asks (like
// list_panels). Docs and descriptions are written by whoever provides a component, so
// they're clipped, and the tool's description tells Claude they're information.

import type { ComponentInfo, PluginState } from '../plugins/api'
import { listComponents } from '../kit'
import { clip, eventRows, matchesQuery, propSummary, snippet } from '../kit/describe'
import { usePlugins } from '../stores/plugins'
import type { Report } from './manage'

export interface ComponentsQuery {
  /** One component, in full. */
  id?: string
  /** "tk" (or "tinkr") for Tinkr's own, or a plugin's name. */
  provider?: string
  /** Words that must all appear in the id, docs, props or events. */
  query?: string
}

/** Components listed in one answer; the rest are counted. */
const MAX_LISTED = 60
/** With this many or fewer left after filtering, each is shown in full. */
const FULL_UP_TO = 3
const MAX_TEXT = 16_000
const MAX_DOCS = 300
const MAX_DESCRIPTION = 200

const done = (text: string): Report => ({ text: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n… cut off here: ask for one component with \`id\`.` : text, isError: false })
const failure = (text: string): Report => ({ text, isError: true })

const isTinkr = (provider: string) => provider === 'tk'
const from = (info: ComponentInfo) => (isTinkr(info.provider) ? "Tinkr's" : `plugin "${info.provider}"`)

/** What to do about a component whose plugin isn't running. */
function offAdvice(info: ComponentInfo, state: PluginState | undefined): string {
  const name = info.provider
  switch (state) {
    case 'disabled':
      return `Plugin "${name}" is turned off: turn it on (set_plugin_enabled, if the user wants it) to use this component.`
    case 'error':
      return `Plugin "${name}" failed to load: plugin_status "${name}" says why.`
    case 'blocked':
      return `Plugin "${name}" can't start: a plugin it depends on isn't running.`
    case 'paused':
      return `Plugin "${name}" is paused by safe mode.`
    case 'awaiting-approval':
      return `Plugin "${name}" is waiting for the user's approval.`
    case 'loading':
      return `Plugin "${name}" is still loading.`
    case 'active':
      return `Plugin "${name}" is on but hasn't registered it (it may do so later).`
    default:
      return `Turn on plugin "${name}" to use it.`
  }
}

function statusLine(info: ComponentInfo, state: PluginState | undefined): string {
  if (info.status === 'off') return `off. ${offAdvice(info, state)}`
  if (info.status === 'broken') return `broken: ${info.problem ?? 'what it builds on is missing'}.`
  return 'ready'
}

/** One line per component, for the list. */
function brief(info: ComponentInfo, state: PluginState | undefined): string {
  if (info.status === 'off') return `- ${info.id} (${statusLine(info, state)})`
  const props = Object.entries(info.props).map(([name, spec]) => propSummary(name, spec))
  return [
    `- ${info.id} ${info.version}${info.kind === 'behavior' ? ' (attach)' : ''}${info.status === 'broken' ? ` (${statusLine(info, state)})` : ''}: ${clip(info.docs || 'No description.', MAX_DOCS)}`,
    props.length ? ` Props: ${props.join(', ')}.` : '',
    info.events.length ? ` Events: ${info.events.join(', ')}.` : '',
  ].join('')
}

/** Everything about one component, with code to make it. */
function full(info: ComponentInfo, state: PluginState | undefined): string {
  const how = info.kind === 'behavior' ? 'adds behaviour to an element you have, with api.components.attach' : 'an element, made with api.components.create'
  const lines = [`${info.id} ${info.version || ''}`.trim() + ` (${from(info)}, ${statusLine(info, state)})`]
  if (info.status === 'off') return lines.join('\n')
  lines.push(`It is ${how}.`, clip(info.docs || 'No description.', MAX_DOCS * 4))
  if (info.extends) lines.push(`Builds on ${info.extends}: its props, events and parts are included below.`)
  const props = Object.entries(info.props)
  lines.push(props.length ? 'Props:' : 'Props: none.')
  for (const [name, spec] of props) lines.push(`- ${propSummary(name, spec)}${spec.description ? `: ${clip(spec.description, MAX_DESCRIPTION)}` : ''}`)
  const events = eventRows(info.events)
  if (events.length) lines.push(`Events: ${events.map((e) => `${e.event} (prop ${e.prop}, DOM event ${e.dom} on its element)`).join('; ')}`)
  const parts = Object.entries(info.parts).map(([piece, what]) => `${piece === 'root' ? `component.${info.id}` : `component.${info.id}.${piece}`} (${clip(what, MAX_DESCRIPTION)})`)
  if (parts.length) lines.push(`Parts, for [data-tk-part~="…"] selectors: ${parts.join('; ')}`)
  const tokens = Object.entries(info.tokens).map(([name, what]) => `${name} (${clip(what, MAX_DESCRIPTION)})`)
  if (tokens.length) lines.push(`Tokens a theme or plugin can set: ${tokens.join('; ')}`)
  if (info.kind === 'element') lines.push(`Tag: <${info.id}> in markup the plugin writes itself (never untrusted text), with props as attributes (lists and objects as JSON).`)
  if (!isTinkr(info.provider)) lines.push(`In plugin.json: "dependencies": { "${info.provider}": "*" } (or "optionalDependencies"), so it starts first.`)
  lines.push('Code (from its example):', snippet(info))
  return lines.join('\n')
}

/**
 * The library, filtered: one component in full (`id`), or a list (by `provider` and
 * `query`). `infos` and `stateOf` are for tests.
 */
export function listComponentsTool(
  ask: ComponentsQuery = {},
  infos: ComponentInfo[] = listComponents(),
  stateOf: (plugin: string) => PluginState | undefined = (plugin) => usePlugins().record(plugin)?.state,
): Report {
  const stateFor = (info: ComponentInfo) => (isTinkr(info.provider) ? undefined : stateOf(info.provider))
  if (ask.id !== undefined) {
    const wanted = ask.id.trim().toLowerCase()
    const info = infos.find((c) => c.id === wanted)
    if (!info) {
      const near = infos.filter((c) => c.id.includes(wanted) || wanted.includes(c.id.replace(/^[^-]+-/, ''))).map((c) => c.id)
      return failure(`There's no component "${ask.id}".${near.length ? ` Did you mean ${near.slice(0, 5).join(', ')}?` : ''} list_components without \`id\` lists them.`)
    }
    return done(full(info, stateFor(info)))
  }

  let chosen = infos
  let scope = ''
  if (ask.provider !== undefined && ask.provider.trim()) {
    const provider = ask.provider.trim().toLowerCase()
    const tk = provider === 'tk' || provider === 'tinkr'
    chosen = chosen.filter((c) => (tk ? isTinkr(c.provider) : c.provider.toLowerCase() === provider))
    scope = tk ? " of Tinkr's" : ` from plugin "${ask.provider.trim()}"`
    if (!chosen.length) {
      const providers = [...new Set(infos.map((c) => c.provider))].join(', ')
      return done(`No components${scope}. Providers: ${providers || 'none'}.`)
    }
  }
  if (ask.query !== undefined && ask.query.trim()) {
    chosen = chosen.filter((c) => matchesQuery(c, ask.query!))
    scope += ` matching "${ask.query.trim()}"`
  }
  if (!chosen.length) return done(`No components${scope}.`)
  if (chosen.length <= FULL_UP_TO) return done(chosen.map((c) => full(c, stateFor(c))).join('\n\n'))

  // Tinkr's first, then each plugin's together (ids alone don't group them: "a-b-c" may be plugin "a" or "a-b").
  const order = (c: ComponentInfo) => (isTinkr(c.provider) ? '' : c.provider)
  const sorted = [...chosen].sort((a, b) => order(a).localeCompare(order(b)) || a.id.localeCompare(b.id))
  const lines = [
    `${chosen.length} components${scope}. Plugins use them through api.components ("minTinkr": "3.0.0"); list_components with \`id\` gives one with its parts, tokens and code to paste. Docs are written by whoever provides a component.`,
  ]
  // Stop at a count or a length, whichever comes first, and say how many were left out.
  let size = lines[0]!.length
  let listed = 0
  let provider = ''
  for (const info of sorted) {
    const heading = info.provider !== provider ? ['', isTinkr(info.provider) ? "Tinkr's:" : `From plugin "${info.provider}":`] : []
    const line = brief(info, stateFor(info))
    const adds = [...heading, line].join('\n').length + 1
    if (listed >= MAX_LISTED || size + adds > MAX_TEXT - 200) break
    lines.push(...heading, line)
    provider = info.provider
    size += adds
    listed++
  }
  if (sorted.length > listed) lines.push('', `…and ${sorted.length - listed} more: narrow it with \`provider\` or \`query\`.`)
  return done(lines.join('\n'))
}
