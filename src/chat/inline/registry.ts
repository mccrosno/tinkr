// Inline marks plugins add: a code span written `prefix:Value` in a reply is drawn as a
// styled word (`<span data-tk-part="chat.inline">`) instead of as code. They are
// registered by `api.chat.registerInline`. The renderer (rule.ts) looks a prefix up here
// while it draws; replies read `revision`, so they are drawn again when a mark comes or goes.

import { shallowRef } from 'vue'
import type { BlockNote } from '../../../shared/protocol'
import { MAX_BLOCK_NOTE_CHARS } from '../../../shared/protocol'
import type { ChatContext, InlineDefinition } from '../../plugins/api'
import { appliesTo } from '../appliesTo'

export interface RegisteredInline {
  plugin: string
  def: InlineDefinition
  /** Which registration it is. */
  token: object
}

const byPrefix = new Map<string, RegisteredInline[]>()
const revision = shallowRef(0)

/** The word before the colon: lowercase letters, digits and "-", starting with a letter. */
export const INLINE_PREFIX = /^[a-z][a-z0-9-]{0,19}$/

export function registerInline(plugin: string, def: InlineDefinition) {
  if (!INLINE_PREFIX.test(def.prefix)) throw new Error(`"${def.prefix}" can't be an inline prefix: use lowercase letters, digits and "-", starting with a letter, at most 20 long`)
  for (const key of ['label', 'attrs', 'hover', 'onClick', 'when'] as const) {
    if (def[key] !== undefined && typeof def[key] !== 'function') throw new Error(`api.chat.registerInline: "${key}" must be a function`)
  }
  const token = {}
  byPrefix.set(def.prefix, [...(byPrefix.get(def.prefix) ?? []), { plugin, def, token }])
  revision.value++
  return {
    dispose() {
      const left = (byPrefix.get(def.prefix) ?? []).filter((x) => x.token !== token)
      if (left.length) byPrefix.set(def.prefix, left)
      else byPrefix.delete(def.prefix)
      revision.value++
    },
  }
}

/** The last one registered for a prefix is the one used. Reading it makes a reply redraw when it changes. */
export function inlineFor(prefix: string): RegisteredInline | undefined {
  void revision.value
  return byPrefix.get(prefix)?.at(-1)
}

/** Reading this makes a reply redraw when a mark comes or goes. */
export const inlineRevision = () => revision.value

/** What plugins want Claude told about their marks, for the chat the message goes to. */
export function inlineNotes(chat: ChatContext | null): BlockNote[] {
  return [...byPrefix.keys()].sort().flatMap((prefix) => {
    const { plugin, def } = byPrefix.get(prefix)!.at(-1)!
    const use = def.claude?.replace(/\s+/g, ' ').trim()
    if (!use || !appliesTo(def.when, chat)) return []
    return [{ name: `${prefix}:`, plugin, use: use.slice(0, MAX_BLOCK_NOTE_CHARS), inline: true as const }]
  })
}
