// Links a plugin finds in what a terminal prints. TerminalView asks this once per visible
// line; a plugin supplies a pattern and what a click does, never touches the terminal.

import { reactive } from 'vue'
import type { TerminalLinkDefinition } from '../plugins/api'

const MAX_PER_LINE = 20
const MAX_LINE = 2000
const MAX_PATTERN = 300

interface Registered {
  plugin: string
  regex: RegExp
  def: TerminalLinkDefinition
}

const all = reactive<Registered[]>([])

/** Add a link pattern; the result takes it away. Throws if the pattern isn't a usable regular expression. */
export function registerTerminalLinks(plugin: string, def: TerminalLinkDefinition): () => void {
  if (typeof def?.pattern !== 'string' || !def.pattern || def.pattern.length > MAX_PATTERN) throw new Error(`a terminal link's "pattern" should be a regular expression of up to ${MAX_PATTERN} characters`)
  if (typeof def.onClick !== 'function') throw new Error('a terminal link needs an "onClick" function')
  let regex: RegExp
  try {
    regex = new RegExp(def.pattern, 'g')
  } catch (e) {
    throw new Error(`a terminal link's "pattern" isn't a regular expression: ${(e as Error).message}`)
  }
  const entry: Registered = { plugin, regex, def }
  all.push(entry)
  return () => {
    const i = all.indexOf(entry)
    if (i >= 0) all.splice(i, 1)
  }
}

export interface LineLink {
  /** Zero-based columns, end exclusive. */
  from: number
  to: number
  text: string
  tooltip?: string
  click(): void
}

/** The links in one line of text. A pattern that matches nothing, or an empty string, is skipped. */
export function linksIn(line: string, guard: (plugin: string, fn: () => void) => void = (_p, fn) => fn()): LineLink[] {
  if (!all.length || !line) return []
  const text = line.slice(0, MAX_LINE)
  const found: LineLink[] = []
  for (const { plugin, regex, def } of all) {
    regex.lastIndex = 0
    let count = 0
    for (let m = regex.exec(text); m && count < MAX_PER_LINE; m = regex.exec(text)) {
      if (!m[0]) {
        regex.lastIndex++
        continue
      }
      count++
      const matched = m[0]
      found.push({
        from: m.index,
        to: m.index + matched.length,
        text: matched,
        tooltip: typeof def.tooltip === 'string' ? def.tooltip.slice(0, 120) : undefined,
        click: () => guard(plugin, () => def.onClick(matched, [...m] as string[])),
      })
    }
  }
  // Where two patterns overlap, the earlier one keeps the text.
  found.sort((a, b) => a.from - b.from)
  return found.filter((l, i) => i === 0 || l.from >= found[i - 1]!.to)
}
