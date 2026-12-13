// The chat log frame's pure helpers (docs/design/skins-3.1.0.md §6.3): the stores' values in,
// the view-model's input out, and the empty chat's welcome words. No Vue or stores, so they are
// tested without a page (test/skinChat.test.ts); ChatView.vue wires them up.

import type { ChatLogInput, ChatLogState } from '../../kit/skin/targets/chatlog'

/** What the log reads from the stores. */
export interface ChatLogSource {
  openingChat: boolean
  messages: number
  sessionId: string | null
  /** The project this chat is the start of, if it is. */
  currentProject: string | null
  /** Why the chat can't be used now, if it can't. */
  blocker: string | null
  agentId: string
  agentLabel: string
  /** The open folder's name, or null with none. */
  folderName: string | null
  /** The shortcut that asks Claude about the selected code, if one is set. */
  askKey: string | null
  /** The rows drawn (after folding and grouping). */
  rows: number
}

/** What the column shows: the same choices ChatView's template makes in order. */
export function logState(s: Pick<ChatLogSource, 'openingChat' | 'messages' | 'sessionId' | 'currentProject' | 'blocker'>): ChatLogState {
  if (s.openingChat) return 'opening'
  if (!s.messages && !s.sessionId && s.currentProject) return 'project'
  if (!s.messages && !s.blocker) return 'empty'
  return 'log'
}

/**
 * The empty chat's welcome as words, with the folder's name apart (a skin can set it off):
 * `before`, `name` (empty when there is no folder), `after`. The same words as the template's.
 */
export function welcome(s: Pick<ChatLogSource, 'agentId' | 'agentLabel' | 'folderName' | 'askKey'>): { before: string; name: string; after: string } {
  if (s.agentId !== 'claude') {
    const asks = "It asks before changing files or running commands. Its changes aren't shown as diffs."
    return s.folderName
      ? { before: `${s.agentLabel} works in `, name: s.folderName, after: `. ${asks}` }
      : { before: `${s.agentLabel} chats without a folder. ${asks}`, name: '', after: '' }
  }
  if (s.folderName) {
    const ask = s.askKey ? ` (${s.askKey})` : ''
    return { before: 'Claude works in ', name: s.folderName, after: `. Its edits show up as diffs you accept or reject. Select code in the editor to ask about it${ask}.` }
  }
  return { before: 'Chat with Claude, and paste or drop images and files to ask about them. Open a folder to let it read and edit your code.', name: '', after: '' }
}

export function chatLogInput(s: ChatLogSource): ChatLogInput {
  const state = logState(s)
  return { state, count: s.rows, empty: state === 'empty' ? welcome(s) : null }
}
