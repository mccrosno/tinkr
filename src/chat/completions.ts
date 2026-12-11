// Words a plugin offers while a trigger character is being typed in the message box, like
// the "@" files. The registry is plain; ChatView asks it as the user types.

import { reactive } from 'vue'
import type { ChatContext, CompletionDefinition, CompletionItem } from '../plugins/api'
import { appliesTo } from './appliesTo'

/** "/" and "@" are Tinkr's own. */
const RESERVED = new Set(['/', '@'])
const MAX_ITEMS = 30
const MAX_TEXT = 200

interface Registered extends CompletionDefinition {
  plugin: string
}

const all = reactive<Registered[]>([])

/** Add a completion; the result takes it away. Throws if the trigger is not one character Tinkr leaves free. */
export function registerCompletion(plugin: string, def: CompletionDefinition): () => void {
  if (typeof def?.trigger !== 'string' || [...def.trigger].length !== 1 || /\s/.test(def.trigger) || RESERVED.has(def.trigger)) {
    throw new Error('a completion’s "trigger" should be one character that is not a space, "/" or "@"')
  }
  if (typeof def.suggest !== 'function') throw new Error('a completion needs a "suggest" function')
  const entry: Registered = { ...def, plugin }
  all.push(entry)
  return () => {
    const i = all.indexOf(entry)
    if (i >= 0) all.splice(i, 1)
  }
}

/** What is being typed: where the trigger is, which one it is and the word after it. */
export interface Typing {
  start: number
  end: number
  trigger: string
  query: string
}

/** The trigger word the caret is in. The trigger must start a word, as the "@" does. */
export function typingAt(text: string, caret: number): Typing | null {
  if (!all.length) return null
  const before = text.slice(0, caret)
  for (const { trigger } of all) {
    const at = before.lastIndexOf(trigger)
    if (at < 0 || (at > 0 && !/\s/.test(before[at - 1]!))) continue
    const query = before.slice(at + trigger.length)
    if (/\s/.test(query)) continue
    const rest = /^[^\s]*/.exec(text.slice(caret))![0]
    return { start: at, end: caret + rest.length, trigger, query }
  }
  return null
}

/** What the plugins offer for it. A plugin that throws offers nothing. */
export function completionsFor(typing: Typing, chat: ChatContext | null): CompletionItem[] {
  const found: CompletionItem[] = []
  for (const def of all) {
    if (def.trigger !== typing.trigger || !appliesTo(def.when, chat)) continue
    let items: unknown
    try {
      items = def.suggest(typing.query.slice(0, MAX_TEXT), chat as ChatContext)
    } catch {
      continue
    }
    if (!Array.isArray(items)) continue
    for (const item of items) {
      if (typeof item?.label !== 'string' || !item.label) continue
      found.push({
        label: item.label.slice(0, MAX_TEXT),
        detail: typeof item.detail === 'string' ? item.detail.slice(0, MAX_TEXT) : undefined,
        insert: typeof item.insert === 'string' ? item.insert.slice(0, 2000) : item.label,
      })
      if (found.length >= MAX_ITEMS) return found
    }
  }
  return found
}

/** The message with the trigger word replaced by what was picked, and where the cursor goes. */
export function applyCompletion(text: string, typing: Typing, insert: string) {
  const after = text.slice(typing.end)
  const space = /^\s/.test(after) ? '' : ' '
  return { text: text.slice(0, typing.start) + insert + space + after, caret: typing.start + insert.length + 1 }
}
