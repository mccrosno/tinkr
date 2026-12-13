// view:composer: the row under the message box as a skin target. Contract
// `view:composer@0.1` (experimental: it may change in any minor release,
// docs/design/skins-3.1.0.md §8.4).
//
// The VM is built by `composerVM` from plain inputs (src/views/composer/input.ts reads them
// from the chat store). It holds the toolbar's own buttons as bundles: Attach, and Send or
// "Queue message" (both `type=submit`: they submit the message box's form, so the skin must
// stay inside it). What isn't the toolbar's to draw is a port:
//  - `controls`: the agent, mode and model pickers, what was allowed in this chat, the
//    worktree switch and plugins' toolbar buttons (Vue keeps them, with their menus);
//  - `stop`: the Stop button while a reply runs. It is the separate protected target `tk-stop`
//    (stop.ts); the port holds whatever draws it, so a skin here can't change its protection.
// The message box itself (ComposerInput) is outside this view, a port of the chat's own.
//
// Tinkr's own skin is a template (below), which is also the fallback for any other skin.

import { UI_ICONS } from '../../../builtins/icons'
import { makeBundle, type Bundle, type IconRef } from '../../model/bundle'
import { CONTROL_LABELS, type ControlLabels } from '../../model/items'
import type { Contract, ObjectShape } from '../contract'
import { share } from '../share'
import { compileTemplate } from '../template/compile'
import type { SkinDef, SkinTarget } from '../types'

export interface ComposerVM {
  /** data-tk-part=chat.toolbar. */
  readonly root: Bundle
  /** A reply is running: Stop is in its port, and a message can be queued. */
  readonly busy: boolean
  readonly attach: { readonly button: Bundle; readonly icon: IconRef; readonly label: string; readonly showLabel: boolean }
  /** The agent's name, when it isn't Claude and can't be changed in this chat. */
  readonly agentName: null | { readonly label: Bundle; readonly text: string }
  /** How full the context is. */
  readonly context: null | { readonly meter: Bundle; readonly percent: number; readonly full: boolean }
  /** While a reply runs and there is something to send: add it to the queue. */
  readonly queueAdd: null | { readonly button: Bundle; readonly icon: IconRef }
  /** Not while a reply runs. */
  readonly send: null | { readonly button: Bundle; readonly icon: IconRef }
  readonly labels: ControlLabels
}

export const COMPOSER_PORTS = ['controls', 'stop'] as const

const icon: ObjectShape['fields'][string] = { kind: 'icon' }
const button = { kind: 'bundle', needs: 'button' } as const

export const composerContract: Contract<ComposerVM> = {
  target: 'view:composer',
  version: '0.1',
  vm: {
    kind: 'object',
    fields: {
      root: { kind: 'bundle', needs: 'any' },
      busy: { kind: 'boolean' },
      attach: { kind: 'object', fields: { button, icon, label: { kind: 'string' }, showLabel: { kind: 'boolean' } } },
      agentName: { kind: 'object', nullable: true, fields: { label: { kind: 'bundle', needs: 'any' }, text: { kind: 'string' } } },
      context: { kind: 'object', nullable: true, fields: { meter: { kind: 'bundle', needs: 'any' }, percent: { kind: 'number' }, full: { kind: 'boolean' } } },
      queueAdd: { kind: 'object', nullable: true, fields: { button, icon } },
      send: { kind: 'object', nullable: true, fields: { button, icon } },
      labels: { kind: 'enum', values: [...CONTROL_LABELS] },
    },
  },
  ports: COMPOSER_PORTS,
  example: undefined as unknown as ComposerVM, // set below, once composerVM exists
}

// ---- the view-model --------------------------------------------------------------------

/** What the toolbar shows, read from the chat store. */
export interface ComposerInput {
  /** Why the chat can't be used now (a reason), which also turns Attach off. */
  blocked: boolean
  busy: boolean
  /** The message box has something to send. */
  canSubmit: boolean
  /** The agent's name when it is shown as plain text (not Claude, not changeable). */
  agentName: string | null
  /** 0 to 100, or null before the first reply. */
  contextPercent: number | null
  /** Send's tooltip. */
  sendHint: string
  /** Queue message's tooltip. */
  queueHint: string
  labels: ControlLabels
}

export interface ComposerActions {
  /** Opens the file picker. */
  attach(): void
}

const ref = (d: string, name: string): IconRef => Object.freeze({ d, name })

export function composerVM(input: ComposerInput, act: ComposerActions, prev?: ComposerVM | null): ComposerVM {
  const next: ComposerVM = {
    root: makeBundle('root', { 'data-tk-part': 'chat.toolbar' }),
    busy: input.busy,
    attach: {
      button: makeBundle('attach', { type: 'button', 'aria-label': 'Attach files', title: 'Attach any file', disabled: input.blocked ? '' : null, 'data-testid': 'attach', 'data-tk-part': 'chat.attach' }, { click: () => act.attach() }, { needs: 'button' }),
      icon: ref(UI_ICONS.attach, 'attach'),
      label: 'Attach files',
      showLabel: input.labels !== 'icons',
    },
    agentName: input.agentName ? { label: makeBundle('agent-name', { 'data-testid': 'agent-name' }), text: input.agentName } : null,
    context:
      input.contextPercent === null
        ? null
        : {
            meter: makeBundle('context', {
              role: 'img',
              'aria-label': `Context ${input.contextPercent}% full`,
              title: `Context ${input.contextPercent}%\nHow close this chat was to being compacted or full after the last reply`,
              'data-testid': 'context-used',
            }),
            percent: input.contextPercent,
            full: input.contextPercent >= 80,
          },
    queueAdd:
      input.busy && input.canSubmit
        ? { button: makeBundle('queue-add', { type: 'submit', 'aria-label': 'Queue message', title: input.queueHint, 'data-testid': 'queue-add' }, {}, { needs: 'button' }), icon: ref(UI_ICONS.send, 'send') }
        : null,
    send: input.busy
      ? null
      : {
          button: makeBundle('send', { type: 'submit', 'aria-label': 'Send', title: input.sendHint, disabled: input.canSubmit ? null : '', 'data-testid': 'send', 'data-tk-part': 'chat.send' }, {}, { needs: 'button' }),
          icon: ref(UI_ICONS.send, 'send'),
        },
    labels: input.labels,
  }
  return share(prev, next)
}

const inert: ComposerActions = { attach() {} }

export const COMPOSER_EXAMPLE_INPUT: ComposerInput = {
  blocked: false,
  busy: false,
  canSubmit: true,
  agentName: null,
  contextPercent: 42,
  sendHint: 'Send (Ctrl+Enter)\nEnter for a new line',
  queueHint: 'Send after this reply (Ctrl+Enter)',
  labels: 'icons',
}
;(composerContract as { example: ComposerVM }).example = composerVM(COMPOSER_EXAMPLE_INPUT, inert)
;(composerContract as { fixtures?: readonly ComposerVM[] }).fixtures = [
  // A new chat: nothing typed, no context yet.
  composerVM({ ...COMPOSER_EXAMPLE_INPUT, canSubmit: false, contextPercent: null }, inert),
  // A reply running with nothing new typed: Stop only.
  composerVM({ ...COMPOSER_EXAMPLE_INPUT, busy: true, canSubmit: false }, inert),
  // A reply running and a message ready: Stop and Queue message.
  composerVM({ ...COMPOSER_EXAMPLE_INPUT, busy: true }, inert),
  // Another agent, context nearly full, Attach turned off by a blocker, names shown.
  composerVM({ ...COMPOSER_EXAMPLE_INPUT, agentName: 'Codex', contextPercent: 91, blocked: true, labels: 'both' }, inert),
  composerVM({ ...COMPOSER_EXAMPLE_INPUT, contextPercent: 100, labels: 'text' }, inert),
]

// ---- Tinkr's own skin --------------------------------------------------------------------

/** The toolbar as Tinkr draws it, written as a template (the same classes ComposerToolbar.vue uses). */
export const COMPOSER_TEMPLATE = `
<div class="row" tk-bind="root">
  <div class="slot">
    <div class="controls">
      <button class="tk-icon-button" tk-bind="attach.button"><tk-icon tk-bind="attach.icon" class="attach-icon"></tk-icon><span tk-if="attach.showLabel" class="attach-label">{{ attach.label }}</span></button>
      <span tk-if="agentName" class="agent-name" tk-bind="agentName.label">{{ agentName.text }}</span>
      <tk-port name="controls"></tk-port>
    </div>
  </div>
  <div class="end">
    <span tk-if="context" class="context" tk-bind="context.meter" tk-class:full="context.full"><span class="ring" tk-style:--used="context.percent"></span></span>
    <tk-port name="stop"></tk-port>
    <button tk-if="queueAdd" class="round" tk-bind="queueAdd.button"><tk-icon tk-bind="queueAdd.icon" class="round-icon"></tk-icon></button>
    <button tk-if="send" class="round" tk-bind="send.button"><tk-icon tk-bind="send.icon" class="round-icon"></tk-icon></button>
  </div>
</div>
`

export const COMPOSER_CSS = `
/* In the narrowest cards the right side moves to a line of its own: nothing overlaps. */
.row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; }
.slot { position: relative; display: flex; flex: 1 1 0; align-items: center; min-width: 28px; min-height: var(--tk-control-height); overflow: hidden; }
.controls { display: flex; flex: none; align-items: center; gap: 4px; width: max-content; padding: 2px; }
.attach-icon { width: 16px; height: 16px; }
.attach-label { padding: 0 4px; font-size: calc(12.5px * var(--tk-text-scale)); }
.agent-name { flex: none; padding: 0 6px; color: var(--tk-text-muted); font-size: calc(12.5px * var(--tk-text-scale)); }
.end { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 4px; margin-left: auto; }
.context { display: inline-flex; padding: 4px; color: var(--tk-text-muted); }
.context.full { color: var(--tk-warn); }
.ring { width: 14px; height: 14px; border-radius: 50%; background: conic-gradient(currentColor calc(var(--used) * 1%), var(--tk-surface-2) 0); mask: radial-gradient(transparent 4px, #000 4.5px); }
.round { flex: none; display: inline-flex; align-items: center; justify-content: center; width: var(--tk-control-height); height: var(--tk-control-height); padding: 0; border: 0; border-radius: var(--tk-radius-control); background: var(--tk-send-bg); color: var(--tk-send-text); }
.round:hover:not(:disabled) { background: var(--tk-send-bg-hover); }
.round:disabled { background: var(--tk-surface-2); color: var(--tk-text-muted); }
.round-icon { width: 16px; height: 16px; }
`

export const composerDefaultSkin: SkinDef<ComposerVM> = {
  id: 'default',
  target: 'view:composer',
  provider: 'tinkr',
  contract: '0',
  css: COMPOSER_CSS,
  template: compileTemplate(COMPOSER_TEMPLATE, composerContract, { file: 'composer (Tinkr)' }),
}

export const composerTarget: SkinTarget<ComposerVM> = {
  contract: composerContract,
  defaultSkin: composerDefaultSkin,
  events: ['click'],
}
