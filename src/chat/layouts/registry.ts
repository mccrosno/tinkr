// Which `:::name` containers in a reply are layouts. Tinkr's own layouts and plugins'
// register the same way (`api.chat.registerLayout`); the last one registered for a name is
// the one used, so a plugin can replace a built-in layout, and removing it brings the
// built-in one back. Like the block registry (../blocks/registry.ts), which this follows.

import { shallowRef } from 'vue'
import type { ChatContext, LayoutDefinition } from '../../plugins/api'
import type { BlockNote } from '../../../shared/protocol'
import { MAX_BLOCK_NOTE_CHARS } from '../../../shared/protocol'
import type { LayoutRules } from '../blocks/split'
import { appliesTo } from '../appliesTo'
import { MAX_LAYOUT_PROPS } from './props'

export interface RegisteredLayout {
  plugin: string
  builtIn: boolean
  def: LayoutDefinition
  token: object
}

const byName = new Map<string, RegisteredLayout[]>()
/** Replies read this, so they're redrawn when a layout comes or goes. */
const revision = shallowRef(0)
export const layoutRevision = () => revision.value

/** A container's first word: lowercase letters, digits and "-". */
export const LAYOUT_NAME = /^[a-z][a-z0-9-]{0,39}$/

export function registerLayout(plugin: string, builtIn: boolean, def: LayoutDefinition) {
  if (!def || typeof def !== 'object') throw new Error('api.chat.registerLayout takes { name, render }')
  if (!LAYOUT_NAME.test(def.name)) throw new Error(`"${def.name}" can't name a layout: use lowercase letters, digits and "-", starting with a letter`)
  if (typeof def.render !== 'function') throw new Error(`the "${def.name}" layout needs a render function`)
  if (def.props && Object.keys(def.props).length > MAX_LAYOUT_PROPS) throw new Error(`the "${def.name}" layout takes at most ${MAX_LAYOUT_PROPS} props`)
  const token = {}
  byName.set(def.name, [...(byName.get(def.name) ?? []), { plugin, builtIn, def, token }])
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

export function layoutFor(name: string): RegisteredLayout | undefined {
  void revision.value
  return byName.get(name)?.at(-1)
}

export const layoutNames = () => [...byName.keys()].sort()

/** What the reply parser asks: is this a layout, and does it take `---` sections? */
export const layoutRules: LayoutRules = {
  has: (name) => !!layoutFor(name),
  slots: (name) => layoutFor(name)?.def.slots === true,
}

/**
 * What plugins want the agent told about their layouts (Tinkr's own are already in its
 * prompt), for the chat the message goes to. A layout without a `claude` line, or one a
 * plugin limited with `when` to other chats, is left out.
 */
export function layoutNotes(chat: ChatContext | null = null): BlockNote[] {
  return [...byName.keys()].sort().flatMap((name): BlockNote[] => {
    const { plugin, builtIn, def } = byName.get(name)!.at(-1)!
    const use = def.claude?.replace(/\s+/g, ' ').trim()
    return builtIn || !use || !appliesTo(def.when, chat) ? [] : [{ name, plugin, use: use.slice(0, MAX_BLOCK_NOTE_CHARS), layout: true }]
  })
}
