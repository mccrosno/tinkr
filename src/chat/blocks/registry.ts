// Which fenced code blocks in a reply are drawn instead of shown as code. Built-in blocks
// and plugins register the same way (`api.chat.registerBlock`); the last one registered
// for a name is the one used, so a plugin can replace a built-in block, and removing it
// brings the built-in one back.

import { shallowRef } from 'vue'
import type { ChatContext, ReplyBlockDefinition } from '../../plugins/api'
import type { BlockNote } from '../../../shared/protocol'
import { MAX_BLOCK_NOTE_CHARS } from '../../../shared/protocol'
import { appliesTo } from '../appliesTo'
import { inlineNotes } from '../inline/registry'
import { layoutNotes } from '../layouts/registry'

export interface RegisteredBlock {
  plugin: string
  builtIn: boolean
  def: ReplyBlockDefinition
  /** Which registration it is, kept when `redrawBlock` makes a new entry for it. */
  token: object
}

const byName = new Map<string, RegisteredBlock[]>()
/** Replies read this, so they're redrawn when a block comes or goes. */
const revision = shallowRef(0)

/** A fence's first word: lowercase letters, digits and "-". */
export const BLOCK_NAME = /^[a-z][a-z0-9-]{0,39}$/

export function registerBlock(plugin: string, builtIn: boolean, def: ReplyBlockDefinition) {
  if (!BLOCK_NAME.test(def.name)) throw new Error(`"${def.name}" can't name a block: use lowercase letters, digits and "-", starting with a letter`)
  if (typeof def.render !== 'function') throw new Error(`the "${def.name}" block needs a render function`)
  const token = {}
  const entry: RegisteredBlock = { plugin, builtIn, def, token }
  byName.set(def.name, [...(byName.get(def.name) ?? []), entry])
  revision.value++
  return {
    dispose() {
      const left = (byName.get(def.name) ?? []).filter((x) => x.token !== token)
      if (left.length) byName.set(def.name, left)
      else byName.delete(def.name)
      revision.value++
    },
  }
}

/**
 * Draw the blocks of this name again, when something they draw with has changed (a chart
 * type came or went). A new definition object is what the cards watch for.
 */
export function redrawBlock(name: string) {
  const list = byName.get(name)
  const entry = list?.at(-1)
  if (!list || !entry) return
  byName.set(name, [...list.slice(0, -1), { ...entry, def: { ...entry.def } }])
  revision.value++
}

export function blockFor(name: string): RegisteredBlock | undefined {
  void revision.value
  return byName.get(name)?.at(-1)
}

export const blockNames = () => [...byName.keys()].sort()

/**
 * What plugins want Claude told about their blocks and inline marks (Tinkr's own are
 * already in its prompt), for the chat the message goes to: one a plugin limited with
 * `when` is left out of other chats. Sent with each message, in a fixed order so an
 * unchanged set reads the same.
 */
export function blockNotes(chat: ChatContext | null = null): BlockNote[] {
  const blocks = [...byName.keys()]
    .sort()
    .flatMap((name): BlockNote[] => {
      const { plugin, builtIn, def } = byName.get(name)!.at(-1)!
      // Of a card template the agent is told the name only (card_help has the rest).
      if ('template' in def) return [{ name, plugin, use: '', template: true as const }]
      const use = def.claude?.replace(/\s+/g, ' ').trim()
      return builtIn || !use || !appliesTo(def.when, chat) ? [] : [{ name, plugin, use: use.slice(0, MAX_BLOCK_NOTE_CHARS) }]
    })
  return [...blocks, ...inlineNotes(chat), ...layoutNotes(chat)]
}
