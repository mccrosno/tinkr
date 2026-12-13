// view:message: one row of the chat log as a skin target. Contract `view:message@0.1`
// (experimental: it may change in any minor release, docs/design/skins-3.1.0.md §8.4).
//
// The chat log isn't one big template (§5): its frame is `view:chatlog`, and the runtime
// owns the list of rows. Each row is its own instance of this target, keyed by its message,
// built from the message's own VM. A streaming reply changes its text many times a second,
// but the text isn't in the VM: the reply's Markdown is the port `content`, which Vue keeps
// (MessageBody). The row's VM changes only when something a skin draws changes (the reply
// finishing, a tool group opening), and until then the instance isn't touched at all.
//
// One target for every kind of row, with `kind` to draw each its own way (`tk-class:` or
// `tk-if` on it): the rows differ in chrome, not in kind of thing. Everything that is Vue's to
// keep is a port: the message's body (`content`: the reply, the user's text, a tool line or a
// card such as a permission request, a question or a picture), the chips of a user's files and
// code (`attachments`), the Copy button (`copy`) and plugins' marks under it (`below`).
//
// Tinkr's own skin is a template (below), which is also the fallback for any other skin.

import { UI_ICONS } from '../../../builtins/icons'
import { makeBundle, type Bundle, type IconRef } from '../../model/bundle'
import type { Contract, ObjectShape } from '../contract'
import { share } from '../share'
import { compileTemplate } from '../template/compile'
import type { SkinDef, SkinTarget } from '../types'

/**
 * What a row is. `tools` is a run of two or more tool calls folded into one line (with step by
 * step progress on); `artifact` is a picture or page Claude showed (or several, as a gallery);
 * `permission` is a request for the user's OK, a plan, or questions.
 */
export const MESSAGE_KINDS = ['user', 'assistant', 'tool', 'tools', 'permission', 'spawn', 'notice', 'artifact', 'local', 'error'] as const
export type MessageKind = (typeof MESSAGE_KINDS)[number]

export type ToolGroupState = 'running' | 'error' | 'done'

export interface MessageVM {
  readonly kind: MessageKind
  /** data-tk-part=chat.message (chat.toolGroup for `tools`), data-tk-role, data-tk-state, data-outcome and data-request. */
  readonly root: Bundle
  /** The reply is still arriving. */
  readonly streaming: boolean
  /** A user's message with text: drawn as a bubble. */
  readonly bubble: boolean
  /** The box round the `content` port: data-tk-part=chat.bubble or chat.local. */
  readonly content: Bundle
  /** A `tools` group is unfolded (its calls are the content). */
  readonly open: boolean
  /** A local command's name, shown above its output (only when it has one). */
  readonly local: null | { readonly command: string }
  /** A local command still being worked out: its words ("" when it isn't). */
  readonly thinking: string
  /** A finished reply's line: "stopped · model · 3 s · cost". */
  readonly meta: string
  /** The row's foot has something in it: the Copy button, `meta` or the buttons below. */
  readonly footer: boolean
  /** How many pictures or pages an `artifact` row holds (more than one is a gallery). */
  readonly count: number
  /** A notice: a line of words, role=status. */
  readonly notice: null | { readonly text: string; readonly status: Bundle }
  /** An error: its words, and when it is the login stopping working, the button that signs in again. */
  readonly error: null | { readonly text: string; readonly signIn: null | { readonly button: Bundle; readonly label: string } }
  /** A `tools` group: its head, a button that unfolds it. */
  readonly group: null | { readonly head: Bundle; readonly summary: string; readonly chevron: string; readonly state: ToolGroupState; readonly count: number }
  /** A user's message: start a new chat from just before it. */
  readonly fork: null | { readonly button: Bundle; readonly icon: IconRef }
  /** A user's message: drop it and everything after it. */
  readonly rewind: null | { readonly button: Bundle; readonly icon: IconRef }
}

export const MESSAGE_PORTS = ['content'] as const
export const MESSAGE_OPTIONAL_PORTS = ['attachments', 'copy', 'below'] as const

const icon: ObjectShape['fields'][string] = { kind: 'icon' }
const button = { kind: 'bundle', needs: 'button' } as const

export const messageContract: Contract<MessageVM> = {
  target: 'view:message',
  version: '0.1',
  vm: {
    kind: 'object',
    fields: {
      kind: { kind: 'enum', values: [...MESSAGE_KINDS] },
      root: { kind: 'bundle', needs: 'any' },
      streaming: { kind: 'boolean' },
      bubble: { kind: 'boolean' },
      content: { kind: 'bundle', needs: 'any', required: false },
      open: { kind: 'boolean' },
      local: { kind: 'object', nullable: true, fields: { command: { kind: 'string' } } },
      thinking: { kind: 'string' },
      meta: { kind: 'string' },
      footer: { kind: 'boolean' },
      count: { kind: 'number' },
      notice: { kind: 'object', nullable: true, fields: { text: { kind: 'string' }, status: { kind: 'bundle', needs: 'any' } } },
      error: {
        kind: 'object',
        nullable: true,
        fields: { text: { kind: 'string' }, signIn: { kind: 'object', nullable: true, fields: { button, label: { kind: 'string' } } } },
      },
      group: {
        kind: 'object',
        nullable: true,
        fields: { head: button, summary: { kind: 'string' }, chevron: { kind: 'string' }, state: { kind: 'enum', values: ['running', 'error', 'done'] }, count: { kind: 'number' } },
      },
      fork: { kind: 'object', nullable: true, fields: { button, icon } },
      rewind: { kind: 'object', nullable: true, fields: { button, icon } },
    },
  },
  ports: MESSAGE_PORTS,
  optionalPorts: MESSAGE_OPTIONAL_PORTS,
  example: undefined as unknown as MessageVM, // set below, once messageVM exists
}

// ---- the view-model --------------------------------------------------------------------

/**
 * One row, as plain values (src/views/message/input.ts reads them from the chat store). It
 * holds nothing that changes while a reply streams: the reply's text is not in it.
 */
export interface MessageInput {
  /** The row's key: its message's id (a group's or gallery's, its first). */
  id: number
  kind: MessageKind
  /** The message's role as the page says it (data-tk-role); null for a tool group. */
  role: string | null
  streaming: boolean
  /** The turn's outcome on a finished reply. */
  outcome: string | null
  /** The permission or question this row is, for scrolling to it. */
  requestId: string | null
  bubble: boolean
  text: string
  command: string
  thinking: boolean
  meta: string
  footer: boolean
  count: number
  group: null | { summary: string; state: ToolGroupState; open: boolean; count: number }
  /** A user's message that can be forked or rewound: whether each is turned off now. */
  fork: null | { disabled: boolean }
  rewind: null | { disabled: boolean; title: string }
  signIn: boolean
}

/** What a row's buttons do. Each reads state when called (by the row's id), so bundles can be kept between VMs. */
export interface MessageActions {
  /** Right-click on a row: a plugin's menu for the message, if it has one. */
  contextMenu(id: number, e: MouseEvent): void
  toggleGroup(id: number): void
  fork(id: number): void
  rewind(id: number, anchor: HTMLElement): void
  signIn(): void
}

const ref = (d: string, name: string): IconRef => Object.freeze({ d, name })

/** A group's fold marker. */
export const chevronFor = (open: boolean) => (open ? '▾' : '▸')

/** What the root says about the row for themes, scripts and the "scroll to the question" jump. */
export function rowAttrs(input: Pick<MessageInput, 'kind' | 'role' | 'streaming' | 'outcome' | 'requestId'> & { groupState?: ToolGroupState }): Record<string, string | null> {
  if (input.kind === 'tools') {
    return { 'data-tk-part': 'chat.toolGroup', 'data-tk-state': input.groupState && input.groupState !== 'done' ? input.groupState : null }
  }
  return {
    'data-tk-part': 'chat.message',
    'data-tk-role': input.role,
    'data-outcome': input.outcome,
    'data-request': input.requestId,
    'data-tk-state': input.streaming ? 'streaming' : null,
  }
}

export function messageVM(input: MessageInput, act: MessageActions, prev?: MessageVM | null): MessageVM {
  const id = input.id
  const next: MessageVM = {
    kind: input.kind,
    root: makeBundle(String(id), rowAttrs({ ...input, groupState: input.group?.state }), { contextmenu: (e) => act.contextMenu(id, e as MouseEvent) }),
    streaming: input.streaming,
    bubble: input.bubble,
    content: makeBundle('row-content', { 'data-tk-part': input.bubble ? 'chat.bubble' : input.kind === 'local' ? 'chat.local' : null }, {}, { required: false }),
    open: input.group?.open ?? false,
    local: input.kind === 'local' && input.command ? { command: input.command } : null,
    thinking: input.thinking ? 'Thinking…' : '',
    meta: input.meta,
    footer: input.footer,
    count: input.count,
    notice: input.kind === 'notice' ? { text: input.text, status: makeBundle('row-status', { role: 'status' }) } : null,
    error:
      input.kind === 'error'
        ? {
            text: input.text,
            signIn: input.signIn ? { button: makeBundle('row-sign-in', { type: 'button', 'data-testid': 'sign-in-again' }, { click: () => act.signIn() }, { needs: 'button' }), label: 'Sign in again…' } : null,
          }
        : null,
    group: input.group
      ? {
          head: makeBundle('row-group', { 'aria-expanded': String(input.group.open) }, { click: () => act.toggleGroup(id) }, { needs: 'button' }),
          summary: input.group.summary,
          chevron: chevronFor(input.group.open),
          state: input.group.state,
          count: input.group.count,
        }
      : null,
    fork: input.fork
      ? {
          button: makeBundle(
            'row-fork',
            { type: 'button', 'aria-label': 'Fork from here', title: 'Fork: start a new chat from just before this message', disabled: input.fork.disabled ? '' : null, 'data-testid': 'fork' },
            { click: () => act.fork(id) },
            { needs: 'button' },
          ),
          icon: ref(UI_ICONS.fork, 'fork'),
        }
      : null,
    rewind: input.rewind
      ? {
          button: makeBundle(
            'row-rewind',
            { type: 'button', 'aria-label': 'Rewind to here', title: input.rewind.title, disabled: input.rewind.disabled ? '' : null, 'data-testid': 'rewind' },
            { click: (_e, el) => act.rewind(id, el) },
            { needs: 'button' },
          ),
          icon: ref(UI_ICONS.rewind, 'rewind'),
        }
      : null,
  }
  return share(prev, next)
}

const inert: MessageActions = { contextMenu() {}, toggleGroup() {}, fork() {}, rewind() {}, signIn() {} }

const BASE: MessageInput = {
  id: 1,
  kind: 'assistant',
  role: 'assistant',
  streaming: false,
  outcome: null,
  requestId: null,
  bubble: false,
  text: '',
  command: '',
  thinking: false,
  meta: '',
  footer: false,
  count: 0,
  group: null,
  fork: null,
  rewind: null,
  signIn: false,
}
const REWIND_TITLE = 'Rewind: drop this message and everything after it, and choose whether to put back the files Claude changed'

/** A fixture per kind and state, as the log builds them. */
export const MESSAGE_FIXTURE_INPUTS: Readonly<Record<string, MessageInput>> = {
  user: { ...BASE, id: 1, kind: 'user', role: 'user', bubble: true, footer: true, fork: { disabled: false }, rewind: { disabled: false, title: REWIND_TITLE } },
  userBare: { ...BASE, id: 2, kind: 'user', role: 'user', bubble: false, footer: true },
  userBusy: { ...BASE, id: 3, kind: 'user', role: 'user', bubble: true, footer: true, fork: { disabled: true }, rewind: null },
  assistantStreaming: { ...BASE, id: 4, streaming: true },
  assistantDone: { ...BASE, id: 5, outcome: 'success', footer: true, meta: 'Opus 4.5 · 12 s · ~$0.0421 est.' },
  assistantStopped: { ...BASE, id: 6, outcome: 'aborted', footer: true, meta: 'stopped · 3 s' },
  tool: { ...BASE, id: 7, kind: 'tool', role: 'tool' },
  toolsDone: { ...BASE, id: 8, kind: 'tools', role: null, group: { summary: 'Read 3 files, ran 2 commands', state: 'done', open: false, count: 5 } },
  toolsRunning: { ...BASE, id: 9, kind: 'tools', role: null, group: { summary: 'Edited 2 files', state: 'running', open: false, count: 2 } },
  toolsOpenError: { ...BASE, id: 10, kind: 'tools', role: null, group: { summary: 'Ran 4 commands', state: 'error', open: true, count: 4 } },
  permission: { ...BASE, id: 11, kind: 'permission', role: 'permission', requestId: 'req-1' },
  spawn: { ...BASE, id: 12, kind: 'spawn', role: 'spawn' },
  notice: { ...BASE, id: 13, kind: 'notice', role: 'notice', text: 'Compacted the chat: 38% of the context is free.' },
  artifact: { ...BASE, id: 14, kind: 'artifact', role: 'artifact', count: 1 },
  gallery: { ...BASE, id: 15, kind: 'artifact', role: 'artifact', count: 4 },
  local: { ...BASE, id: 16, kind: 'local', role: 'local', command: '/cost' },
  localPending: { ...BASE, id: 17, kind: 'local', role: 'local', command: '/compact', thinking: true },
  error: { ...BASE, id: 18, kind: 'error', role: 'error', text: 'Something went wrong:\nthe connection closed before the reply ended.' },
  errorSignIn: { ...BASE, id: 19, kind: 'error', role: 'error', text: 'Claude is signed out.', signIn: true },
}

;(messageContract as { example: MessageVM }).example = messageVM(MESSAGE_FIXTURE_INPUTS.user!, inert)
;(messageContract as { fixtures?: readonly MessageVM[] }).fixtures = Object.entries(MESSAGE_FIXTURE_INPUTS)
  .filter(([name]) => name !== 'user')
  .map(([, input]) => messageVM(input, inert))

// ---- Tinkr's own skin --------------------------------------------------------------------

/**
 * A row as Tinkr draws it, written as a template (the classes and parts ChatView.vue's rows
 * have). Every kind is one tree, with `kind` choosing what shows: ports can't sit under a
 * condition, so the elements round them stay and take their classes from the kind. A template
 * element has at most 8 classes, so the roles Tinkr's own styles use are classes (user,
 * assistant, tool, permission, artifact, error); spawn, notice and local rows are told apart by
 * `data-tk-role`, as for any theme.
 */
export const MESSAGE_TEMPLATE = `
<article
  tk-bind="root"
  tk-class:msg="kind != 'tools'"
  tk-class:tool-group="kind == 'tools'"
  tk-class:user="kind == 'user'"
  tk-class:assistant="kind == 'assistant'"
  tk-class:tool="kind == 'tool'"
  tk-class:permission="kind == 'permission'"
  tk-class:artifact="kind == 'artifact'"
  tk-class:error="kind == 'error'"
>
  <tk-port name="attachments"></tk-port>
  <button tk-if="group" class="group-head" tk-bind="group.head">
    <span class="chevron" aria-hidden="true">{{ group.chevron }}</span>
    <span class="status" aria-hidden="true" tk-class:running="group.state == 'running'" tk-class:error="group.state == 'error'"></span>
    {{ group.summary }}
  </button>
  <div class="content" tk-bind="content" tk-class:bubble="bubble" tk-class:local="kind == 'local'" tk-class:group-body="open">
    <div tk-if="local" class="command">{{ local.command }}</div>
    <tk-port name="content"></tk-port>
    <div tk-if="thinking" class="meta">{{ thinking }}</div>
  </div>
  <div tk-if="notice" class="meta" tk-bind="notice.status">{{ notice.text }}</div>
  <div tk-if="error" class="error-box">
    {{ error.text }}
    <div tk-if="error.signIn"><button class="tk-button" tk-bind="error.signIn.button">{{ error.signIn.label }}</button></div>
  </div>
  <div class="foot" tk-class:actions="kind == 'user'" tk-class:meta="kind == 'assistant'" tk-class:off="!footer">
    <tk-port name="copy"></tk-port>
    <span tk-if="meta">{{ meta }}</span>
    <button tk-if="fork" class="action" tk-bind="fork.button"><tk-icon tk-bind="fork.icon" class="action-icon"></tk-icon></button>
    <button tk-if="rewind" class="action" tk-bind="rewind.button"><tk-icon tk-bind="rewind.icon" class="action-icon"></tk-icon></button>
  </div>
  <tk-port name="below"></tk-port>
</article>
`

/** The rules ChatView.vue's scoped styles have for rows, for the same look drawn from a template. */
export const MESSAGE_CSS = `
.msg.user { align-self: flex-end; max-width: 80%; display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
.msg.tool, .msg.permission { margin-top: -6px; }
.msg.artifact { max-width: 100%; }
.msg.assistant { overflow-wrap: anywhere; }
.content:not(.bubble):not(.local):not(.group-body) { display: contents; }
.refs { display: flex; flex-wrap: wrap; gap: 4px; }
.bubble { background: var(--tk-user-bubble); color: var(--tk-user-bubble-text); border-radius: var(--tk-radius); padding: 8px 12px; overflow-wrap: anywhere; text-align: left; }
.bubble ol, .bubble ul { padding-left: 1.4em; }
.local { border-left: 2px solid var(--tk-border); padding-left: 10px; overflow-wrap: anywhere; }
.local .command { font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); color: var(--tk-text-muted); margin-bottom: 2px; }
.meta { margin-top: 4px; font-size: calc(12px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.foot { display: contents; }
.foot.off { display: none; }
/* The icon, not its button, lines up with the reply's left edge. */
.foot.meta { display: flex; align-items: center; gap: 4px; margin-left: -5px; }
/* Under a message of the user's: there all along, so showing them moves nothing. */
.foot.actions { display: flex; gap: 2px; margin-bottom: -10px; opacity: 0; }
.msg.user:hover .foot.actions, .foot.actions:focus-within { opacity: 1; }
.action { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); cursor: pointer; }
.action:hover:not(:disabled) { background: var(--tk-surface-2); color: var(--tk-text); }
.action-icon { width: 14px; height: 14px; }
/* Clear of the buttons above, which reach into the gap below the message. */
.foot.actions + .tk-port > .plugin-slot { margin-top: 14px; }
.error-box { background: var(--tk-danger-bg); color: var(--tk-danger); border-radius: var(--tk-radius-sm); padding: 8px 12px; white-space: pre-wrap; }
/* Tool group: a bordered list of tool calls. */
.tool-group { margin-top: -6px; display: flex; flex-direction: column; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); font-size: calc(12.5px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.tool-group .group-head { display: flex; align-items: center; gap: 8px; align-self: stretch; padding: var(--tk-row-padding) 10px; border: 0; background: none; color: inherit; font-size: inherit; text-align: left; cursor: pointer; }
.tool-group .group-head:hover { color: var(--tk-text); }
.tool-group .chevron { width: 10px; flex: none; }
.tool-group .status { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--tk-ok); }
.tool-group .status.running { background: var(--tk-accent); animation: pulse calc(1s * var(--tk-motion-loop)) ease-in-out infinite alternate; }
.tool-group .status.error { background: var(--tk-danger); }
.tool-group .group-body { display: flex; flex-direction: column; border-top: 1px solid var(--tk-border); }
.tool-group .group-body > .tk-port > * + * { border-top: 1px solid var(--tk-border); }
.tool-group .group-body .tool, .tool-group .content > .tk-port > .tool { padding: var(--tk-row-padding) 10px; }
.tool-group .content > .tk-port > .tool { border-top: 1px solid var(--tk-border); }
@keyframes pulse { to { opacity: 0.3; } }
@media (prefers-reduced-motion: reduce) { .tool-group .status.running { animation: none; } }
`

export const messageDefaultSkin: SkinDef<MessageVM> = {
  id: 'default',
  target: 'view:message',
  provider: 'tinkr',
  contract: '0',
  css: MESSAGE_CSS,
  template: compileTemplate(MESSAGE_TEMPLATE, messageContract, { file: 'message (Tinkr)' }),
}

export const messageTarget: SkinTarget<MessageVM> = {
  contract: messageContract,
  defaultSkin: messageDefaultSkin,
  events: ['click', 'contextmenu'],
}
