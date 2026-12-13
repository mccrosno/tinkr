// view:chatlog: the chat's scrolling log as a skin target. Contract `view:chatlog@0.1`
// (experimental: it may change in any minor release, docs/design/skins-3.1.0.md §8.4).
//
// This is the frame: the scroller, the column in it, and what shows while there are no
// messages (a line while a chat opens, the project's overview, "What are we building?").
// It doesn't hold the messages. The rows are a port, `rows`, and Vue keeps the list in it:
// one `view:message` instance per message, keyed by the message and patched only when that
// message's own VM changes (message.ts), so a streaming reply costs one row, not the log.
//
// Scrolling and keeping the end in view stay Tinkr's, whatever draws the frame: the scroller
// is the element carrying the `scroller` bundle, and the column the element with `column`.
// A skin that makes the scroller something that doesn't scroll gets no follow-the-end.
//
// The other ports are what Vue keeps beside the rows: the setup notice, the project overview,
// the task list, the tasks of helper chats (where their questions are), and the working line.
// Permission and question cards in the log are inside their rows (the `content` port of
// `view:message`), not here. The message box, the queue and the changes bar are outside it.
//
// Tinkr's own skin is a template (below), which is also the fallback for any other skin.

import { makeBundle, type Bundle } from '../../model/bundle'
import type { Contract } from '../contract'
import { share } from '../share'
import { compileTemplate } from '../template/compile'
import type { SkinDef, SkinTarget } from '../types'

/** What the column shows: a chat opening, a project's overview, the empty state, or messages. */
export type ChatLogState = 'opening' | 'project' | 'empty' | 'log'

export interface ChatLogVM {
  readonly state: ChatLogState
  /** The element that scrolls (data-tk-part=chat.messages). */
  readonly scroller: Bundle
  /** The column in it, whose height changes as the log grows (Tinkr watches it to stay at the end). */
  readonly column: Bundle
  /** How many rows the log has. */
  readonly count: number
  /** The line shown while a chat opens. */
  readonly opening: string
  /** The empty chat's welcome, as words with the folder's name apart so a skin can set it off. */
  readonly empty: null | { readonly title: string; readonly before: string; readonly name: string; readonly after: string }
}

export const CHATLOG_PORTS = ['rows', 'tasks', 'working'] as const
export const CHATLOG_OPTIONAL_PORTS = ['setup', 'overview', 'todos'] as const

export const chatLogContract: Contract<ChatLogVM> = {
  target: 'view:chatlog',
  version: '0.1',
  vm: {
    kind: 'object',
    fields: {
      state: { kind: 'enum', values: ['opening', 'project', 'empty', 'log'] },
      scroller: { kind: 'bundle', needs: 'region' },
      column: { kind: 'bundle', needs: 'any', required: false },
      count: { kind: 'number' },
      opening: { kind: 'string' },
      empty: { kind: 'object', nullable: true, fields: { title: { kind: 'string' }, before: { kind: 'string' }, name: { kind: 'string' }, after: { kind: 'string' } } },
    },
  },
  ports: CHATLOG_PORTS,
  optionalPorts: CHATLOG_OPTIONAL_PORTS,
  example: undefined as unknown as ChatLogVM, // set below, once chatLogVM exists
}

// ---- the view-model --------------------------------------------------------------------

/** What the frame shows, as plain values (src/views/chatlog/input.ts reads them from the stores). */
export interface ChatLogInput {
  state: ChatLogState
  count: number
  empty: null | { before: string; name: string; after: string }
}

export const CHATLOG_TITLE = 'What are we building?'
export const CHATLOG_OPENING = 'Opening chat…'

export function chatLogVM(input: ChatLogInput, prev?: ChatLogVM | null): ChatLogVM {
  const next: ChatLogVM = {
    state: input.state,
    scroller: makeBundle('scroller', { 'data-tk-part': 'chat.messages' }, {}, { needs: 'region' }),
    column: makeBundle('column', {}, {}, { required: false }),
    count: input.count,
    opening: CHATLOG_OPENING,
    empty: input.state === 'empty' && input.empty ? { title: CHATLOG_TITLE, ...input.empty } : null,
  }
  return share(prev, next)
}

const WELCOME = {
  before: 'Claude works in ',
  name: 'tinkr',
  after: '. Its edits show up as diffs you accept or reject. Select code in the editor to ask about it (Ctrl+L).',
}

export const CHATLOG_FIXTURE_INPUTS: Readonly<Record<string, ChatLogInput>> = {
  // A new chat in a folder.
  empty: { state: 'empty', count: 0, empty: WELCOME },
  // No folder, another agent.
  emptyNoFolder: { state: 'empty', count: 0, empty: { before: 'Codex chats without a folder. It asks before changing files or running commands. Its changes aren\'t shown as diffs.', name: '', after: '' } },
  opening: { state: 'opening', count: 0, empty: null },
  project: { state: 'project', count: 0, empty: null },
  // A short and a long conversation.
  short: { state: 'log', count: 3, empty: null },
  long: { state: 'log', count: 1200, empty: null },
}

;(chatLogContract as { example: ChatLogVM }).example = chatLogVM(CHATLOG_FIXTURE_INPUTS.short!)
;(chatLogContract as { fixtures?: readonly ChatLogVM[] }).fixtures = Object.entries(CHATLOG_FIXTURE_INPUTS)
  .filter(([name]) => name !== 'short')
  .map(([, input]) => chatLogVM(input))

// ---- Tinkr's own skin --------------------------------------------------------------------

/** The log as Tinkr draws it, written as a template (the same classes ChatView.vue uses). */
export const CHATLOG_TEMPLATE = `
<div class="scroller" tk-bind="scroller">
  <div class="column" tk-bind="column">
    <tk-port name="setup"></tk-port>
    <div tk-if="state == 'opening'" class="thinking">{{ opening }}</div>
    <tk-port name="overview"></tk-port>
    <div tk-if="empty" class="empty">
      <h1>{{ empty.title }}</h1>
      <p>{{ empty.before }}<strong tk-if="empty.name">{{ empty.name }}</strong>{{ empty.after }}</p>
    </div>
    <tk-port name="rows"></tk-port>
    <tk-port name="todos"></tk-port>
    <tk-port name="tasks"></tk-port>
    <tk-port name="working"></tk-port>
  </div>
</div>
`

/**
 * The rules ChatView.vue's scoped styles have for the log. The rows port is a box that
 * passes its children through (`display: contents`), so the column's gap still reaches rows.
 */
export const CHATLOG_CSS = `
.scroller { flex: 1; overflow-y: auto; }
.column { max-width: var(--tk-chat-width, 780px); margin: 0 auto; padding: 16px 20px 24px; display: flex; flex-direction: column; gap: 14px; font-size: var(--tk-chat-font-size); }
.empty { text-align: center; margin-top: 18vh; color: var(--tk-text-muted); }
.empty h1 { margin: 0 0 6px; color: var(--tk-text); font-size: calc(22px * var(--tk-text-scale)); font-weight: 600; }
.thinking { color: var(--tk-text-muted); font-style: italic; }
`

export const chatLogDefaultSkin: SkinDef<ChatLogVM> = {
  id: 'default',
  target: 'view:chatlog',
  provider: 'tinkr',
  contract: '0',
  css: CHATLOG_CSS,
  template: compileTemplate(CHATLOG_TEMPLATE, chatLogContract, { file: 'chatlog (Tinkr)' }),
}

export const chatLogTarget: SkinTarget<ChatLogVM> = {
  contract: chatLogContract,
  defaultSkin: chatLogDefaultSkin,
  events: [],
}
