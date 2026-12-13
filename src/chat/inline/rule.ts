// The markdown-it step that draws a plugin's inline marks. It looks only at code spans
// (`tag:Fire`) after the text is parsed, so it never produces raw HTML (the renderer still
// escapes everything), costs nothing for a span that isn't a registered mark, and runs again
// with every chunk of a streaming reply without anything to clean up. What the plugin's
// functions return is plain text, cut short and escaped here.

import type MarkdownIt from 'markdown-it'
import type { ChatContext } from '../../plugins/api'
import { appliesTo } from '../appliesTo'
import { inlineFor } from './registry'

export type Surface = 'reply' | 'user' | 'document'

/** What a render is told about where it draws (markdown-it's `env`). */
export interface RenderEnv {
  /** The chat the text is shown in; absent where there isn't one (a preview, a task's transcript). */
  chat?: ChatContext | null
  surface?: Surface
}

const MARK = /^([a-z][a-z0-9-]{0,19}):(\S[^\n]{0,119})$/
const DEFAULT_SURFACES: Surface[] = ['reply', 'document']
const ATTR_NAME = /^[a-z][a-z0-9-]{0,29}$/
/** Attributes Tinkr puts on the element itself, or uses elsewhere on the window. */
const RESERVED = new Set(['part', 'kind', 'state', 'role', 'key', 'place', 'inline', 'value', 'panel', 'scope', 'skin', 'styled', 'floating', 'activity', 'project'])
const MAX_ATTRS = 6

const plain = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** A plugin's function, called while drawing: its mistakes leave the default, never break the reply. */
export function ask<T>(call: () => T): T | undefined {
  try {
    return call()
  } catch {
    return undefined
  }
}

export function inlineMarks(md: MarkdownIt) {
  md.core.ruler.after('inline', 'tk_inline', (state) => {
    const env = state.env as RenderEnv
    const surface = env.surface ?? 'reply'
    const chat = env.chat ?? null
    for (const block of state.tokens) {
      for (const token of block.children ?? []) {
        if (token.type !== 'code_inline') continue
        const found = MARK.exec(token.content)
        const entry = found ? inlineFor(found[1]!) : undefined
        if (!found || !entry) continue
        if (!(entry.def.surfaces ?? DEFAULT_SURFACES).includes(surface) || !appliesTo(entry.def.when, chat)) continue
        const value = found[2]!.trim()
        const label = plain(ask(() => entry.def.label?.(value)), 120) || value
        const attrs: [string, string][] = []
        const given = ask(() => entry.def.attrs?.(value))
        if (given && typeof given === 'object') {
          for (const [name, text] of Object.entries(given)) {
            if (attrs.length < MAX_ATTRS && ATTR_NAME.test(name) && !RESERVED.has(name)) attrs.push([name, plain(text, 80)])
          }
        }
        token.type = 'tk_inline'
        token.meta = { prefix: found[1], value, label, attrs, pressable: typeof entry.def.onClick === 'function', hoverable: typeof entry.def.hover === 'function' }
      }
    }
  })

  md.renderer.rules.tk_inline = (tokens, i) => {
    const escape = md.utils.escapeHtml
    const { prefix, value, label, attrs, pressable, hoverable } = tokens[i]!.meta as {
      prefix: string
      value: string
      label: string
      attrs: [string, string][]
      pressable: boolean
      hoverable: boolean
    }
    const more = attrs.map(([name, text]) => ` data-tk-${name}="${escape(text)}"`).join('')
    // Reachable without a mouse when there is something to do or to show.
    const reach = pressable ? ' role="button" tabindex="0"' : hoverable ? ' tabindex="0"' : ''
    return `<span class="tk-inline" data-tk-part="chat.inline" data-tk-inline="${escape(prefix)}" data-tk-value="${escape(value)}"${more}${reach}>${escape(label)}</span>`
  }
}
