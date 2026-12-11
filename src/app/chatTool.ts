// The agent's change_chat: pin or unpin a chat, set its model or effort, or move it to a folder. Like projectTool.ts, the sidecar asks the
// user between `checkChatChange` (what it would do, or why it can't) and `changeChat`.

import { MAX_PINNED, placePin, unpin } from '../chat/order'
import type { ChatChange } from '@shared/scheduleTool'

export interface ChatToolDeps {
  /** The pinned chats (app/pinnedChats.ts). */
  pins: { get(): string[]; set(ids: readonly string[]): void }
  /** The asking chat's saved session id, or null if it has none yet. */
  asking: string | null
  /** A chat the agent named (a session id, or the id start_chat returned), as a session id. */
  findChat(name: string): string | undefined
  titleOf(sessionId: string): string
  /** A chat nested under another can't be pinned: only the ones at the top level are. */
  isNested(sessionId: string): boolean
  /** The model values the picker offers that chat, or null when they aren't known (the chat isn't open). */
  modelValues(sessionId: string): string[] | null
  setModel(sessionId: string, value: string): void
  setEffort(sessionId: string, value: string): void
  /** Is this a folder that exists? */
  isFolder(path: string): boolean
  agentOf(sessionId: string): string
  /** Move the chat now, or when its reply ends if it is working. */
  setFolder(sessionId: string, folder: string): void
}

const EFFORTS = ['default', 'low', 'medium', 'high', 'xhigh', 'max']

export interface ChatToolReport {
  text: string
  isError: boolean
}

function plan(ask: ChatChange, deps: ChatToolDeps): { error: string } | { summary: string; run(): string } {
  const id = ask.chatId ? deps.findChat(ask.chatId) : (deps.asking ?? undefined)
  if (!id) return { error: ask.chatId ? 'There is no saved chat with that id. Use chats_search to find one.' : 'This chat has no saved session yet. Name another chat with `chat_id`.' }
  const title = `"${deps.titleOf(id)}"`
  const pins = deps.pins.get()
  if (ask.op === 'pin') {
    if (pins.includes(id)) return { error: `${title} is already pinned.` }
    if (deps.isNested(id)) return { error: `${title} is nested under another chat, and only chats at the top level are pinned. Bring it out with move_chat first.` }
    if (pins.length >= MAX_PINNED) return { error: `Tinkr pins at most ${MAX_PINNED} chats. Unpin one first.` }
    return { summary: `Pin the chat ${title} to the top of the chat list`, run: () => (deps.pins.set(placePin(pins, id, null)), `Pinned ${title}.`) }
  }
  if (ask.op === 'set_model') {
    const value = (ask.value ?? '').trim()
    const offered = deps.modelValues(id)
    if (!value) return { error: 'Give the model `value`.' }
    if (!offered) return { error: `${title} isn’t open, so the models it offers aren’t known. Ask the user to open it.` }
    if (!offered.includes(value)) return { error: `${title} offers: ${offered.join(', ')}.` }
    return { summary: `Switch the chat ${title} to the model ${value}, from its next message on`, run: () => (deps.setModel(id, value), `${title} will use ${value} from its next message.`) }
  }
  if (ask.op === 'set_effort') {
    const value = (ask.value ?? '').trim()
    if (!EFFORTS.includes(value)) return { error: `Effort is one of: ${EFFORTS.join(', ')}.` }
    return { summary: `Set the effort of the chat ${title} to ${value}, from its next message on`, run: () => (deps.setEffort(id, value), `${title} will use ${value} effort from its next message.`) }
  }
  if (ask.op === 'set_folder') {
    const folder = (ask.value ?? '').trim()
    if (!folder) return { error: 'Give the folder’s full path as `value`.' }
    if (deps.agentOf(id) !== 'claude') return { error: 'Only Claude chats can be moved to another folder.' }
    if (!deps.isFolder(folder)) return { error: `${folder} isn’t a folder that exists. Give a full path.` }
    return {
      summary: `Move the chat ${title} to the folder ${folder}`,
      run: () => (deps.setFolder(id, folder), `${title} moves to ${folder} ${id === deps.asking ? 'when your reply ends, so finish the reply now' : 'now, or when its reply ends'}.`),
    }
  }
  if (!pins.includes(id)) return { error: `${title} isn’t pinned.` }
  return { summary: `Unpin the chat ${title}`, run: () => (deps.pins.set(unpin(pins, id)), `Unpinned ${title}.`) }
}

export function checkChatChange(ask: ChatChange, deps: ChatToolDeps): ChatToolReport {
  const planned = plan(ask, deps)
  return 'error' in planned ? { text: planned.error, isError: true } : { text: planned.summary, isError: false }
}

export function changeChat(ask: ChatChange, deps: ChatToolDeps): ChatToolReport {
  const planned = plan(ask, deps)
  return 'error' in planned ? { text: planned.error, isError: true } : { text: planned.run(), isError: false }
}
