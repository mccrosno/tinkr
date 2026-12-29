// view:permission: the card asking the user's OK, as a protected skin target. Contract
// `view:permission@1` (stable, protected: docs/design/skins-3.1.0.md §3.2). It draws three
// of Tinkr's cards, which have one shape: what Claude wants to do (the verb), what exactly
// (a command, a path, or a plan), notes, and the answers.
//   - a permission request (PermissionCard.vue): "Claude wants to run a command" with Allow...
//   - a plan from plan mode (the same card): the plan's Markdown is a port, with Approve,
//     Revise (a box in a port) and Reject;
//   - starting chats (StartChatCard.vue): the chats' instructions and choices are a port.
// Only a card that is waiting for an answer is drawn by a skin. Once answered it is one line
// of Tinkr's own.
//
// The VM is built by `permissionVM` from plain inputs (src/views/permission/input.ts reads
// them from the request). Being protected means every word on the card comes from the VM
// (templates have none of their own), each action is a <button> holding only icons because
// Tinkr writes its word (the bundle's `text`), and the actions are inert until the geometric
// check passes (protect.ts).
//
// Tinkr's own skin is a template (below), which is also the fallback for any other skin.

import { makeBundle, type Bundle, type IconRef } from '../../model/bundle'
import type { Contract } from '../contract'
import { share } from '../share'
import { compileTemplate } from '../template/compile'
import type { SkinDef, SkinTarget } from '../types'

/** The words an action can be, which a skin may style by (`data-kind` in Tinkr's own). */
export type PermissionActionKind =
  | 'allow' | 'allowForChat' | 'allowPlugin' | 'allowAlways' | 'allowAnyFolder' | 'deny'
  | 'approveAuto' | 'approveEdits' | 'approve' | 'revise' | 'reject' | 'cancel' | 'sendChanges'
  | 'start' | 'startFirst' | 'doHere'

export interface PermissionActionVM {
  /** The bundle's key: "action:<kind>". */
  readonly key: string
  readonly kind: PermissionActionKind
  /** A <button> with its word written by Tinkr (`text`), its tooltip and its name. */
  readonly button: Bundle
  readonly icon: IconRef | null
  /** The answer Tinkr leads with (Allow, Approve, Start, Send changes). */
  readonly primary: boolean
  /** Tinkr's own look draws just the icon; the word is still there for a skin that shows it. */
  readonly iconOnly: boolean
}

export interface PermissionVM {
  /** Which card: a request, a plan, or chats about to be started. */
  readonly kind: 'permission' | 'plan' | 'start'
  /** data-testid=permission, data-tk-part=chat.permission, data-tk-kind, role=group. */
  readonly root: Bundle
  /** "Claude wants to", before the verb. */
  readonly lead: string
  /** What Claude wants to do ("run a command"): its words are written by Tinkr. */
  readonly verb: Bundle
  /** The file an edit outside the project would change. */
  readonly path: string | null
  /** The command, path or other detail (never shortened without `more`). Null for a plan, whose text is the `plan` port. */
  readonly detail: null | { readonly body: Bundle; readonly text: string }
  /** The plan's text is in the `plan` port. */
  readonly hasPlan: boolean
  /** The detail is shortened, and this shows or hides the rest. Present whenever it is folded. */
  readonly more: null | { readonly button: Bundle }
  readonly notes: readonly { readonly key: string; readonly text: string }[]
  /** A plan is being sent back: the `revise` port holds its box, and the actions are Cancel and Send changes. */
  readonly revising: boolean
  /** Every answer, in order. A skin must draw them all. */
  readonly actions: readonly PermissionActionVM[]
}

export const PERMISSION_PORTS = ['plan', 'revise', 'form'] as const

const action = { kind: 'bundle', needs: 'button', action: true } as const

export const permissionContract: Contract<PermissionVM> = {
  target: 'view:permission',
  version: '1',
  protected: true,
  vm: {
    kind: 'object',
    fields: {
      kind: { kind: 'enum', values: ['permission', 'plan', 'start'] },
      root: { kind: 'bundle', needs: 'any' },
      lead: { kind: 'string' },
      verb: { kind: 'bundle', needs: 'any' },
      path: { kind: 'string', nullable: true },
      detail: { kind: 'object', nullable: true, fields: { body: { kind: 'bundle', needs: 'any' }, text: { kind: 'string' } } },
      hasPlan: { kind: 'boolean' },
      more: { kind: 'object', nullable: true, fields: { button: action } },
      notes: { kind: 'list', of: { kind: 'object', fields: { key: { kind: 'string' }, text: { kind: 'string' } } } },
      revising: { kind: 'boolean' },
      actions: {
        kind: 'list',
        of: {
          kind: 'object',
          fields: {
            key: { kind: 'string' },
            kind: { kind: 'string' },
            button: action,
            icon: { kind: 'icon', nullable: true },
            primary: { kind: 'boolean' },
            iconOnly: { kind: 'boolean' },
          },
        },
      },
    },
  },
  /** plan: the plan's rendered Markdown. revise: the box for what to change. form: the chats to start (their instructions, models and choices). */
  ports: PERMISSION_PORTS,
  example: undefined as unknown as PermissionVM, // set below, once permissionVM exists
}

// ---- the view-model --------------------------------------------------------------------

/** One answer, as the card offers it. */
export interface PermissionActionInput {
  kind: PermissionActionKind
  /** The word on the button; also its name unless `name` is given. */
  label: string
  /** The tooltip; default: the label. */
  title?: string
  /** The button's name; default: the label. */
  name?: string
  /** SVG path data, or null for a word-only button. */
  icon: string | null
  primary?: boolean
  iconOnly?: boolean
  disabled?: boolean
}

/** What the card shows, read from the request and the stores. */
export interface PermissionInput {
  kind: PermissionVM['kind']
  lead: string
  verb: string
  path: string | null
  /** What is shown of the detail (already shortened when folded), or null for none. */
  detail: string | null
  hasPlan: boolean
  /** Set when the detail is folded: the button's word, and whether the rest is shown. */
  more: null | { label: string; expanded: boolean }
  notes: readonly { key: string; text: string }[]
  revising: boolean
  actions: readonly PermissionActionInput[]
}

/** What the card's buttons do. Each reads state when called, so bundles can be kept between VMs. */
export interface PermissionActions {
  /** Answer with this action (what the SFC does for it is in views/permission/input.ts). */
  answer(kind: PermissionActionKind): void
  /** Show the rest of a folded detail, or fold it again. */
  toggleMore(): void
}

const ref = (d: string): IconRef => Object.freeze({ d })

/** Words that go into a bundle's `text`: runs of white space are one space (an element shows them so anyway). */
export const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

export function permissionVM(input: PermissionInput, act: PermissionActions, prev?: PermissionVM | null): PermissionVM {
  const next: PermissionVM = {
    kind: input.kind,
    root: makeBundle(
      'root',
      {
        'data-testid': 'permission',
        'data-tk-part': 'chat.permission',
        'data-tk-kind': input.kind === 'plan' ? 'plan' : 'permission',
        'data-tk-state': 'pending',
        role: 'group',
        'aria-label': `Permission: ${oneLine(input.verb)}`,
      },
    ),
    lead: input.lead,
    verb: makeBundle('verb', {}, {}, { text: oneLine(input.verb) }),
    path: input.path,
    detail: input.detail === null ? null : { body: makeBundle('detail', {}, {}, { text: input.detail }), text: input.detail },
    hasPlan: input.hasPlan,
    more: input.more
      ? { button: makeBundle('more', { type: 'button', 'aria-expanded': String(input.more.expanded) }, { click: () => act.toggleMore() }, { needs: 'button', text: input.more.label }) }
      : null,
    notes: input.notes.map((n) => ({ key: n.key, text: n.text })),
    revising: input.revising,
    actions: input.actions.map((a) => ({
      key: `action:${a.kind}`,
      kind: a.kind,
      button: makeBundle(
        `action:${a.kind}`,
        { type: 'button', title: a.title ?? a.label, 'aria-label': a.name ?? a.label, disabled: a.disabled ? '' : null },
        { click: () => act.answer(a.kind) },
        { needs: 'button', text: oneLine(a.label) },
      ),
      icon: a.icon === null ? null : ref(a.icon),
      primary: !!a.primary,
      iconOnly: !!a.iconOnly,
    })),
  }
  return share(prev, next)
}

const inert: PermissionActions = { answer() {}, toggleMore() {} }

const ICONS = {
  check: 'M5 12.5l4.5 4.5L19 7.5',
  close: 'M6 6l12 12M18 6L6 18',
  always: 'M2 12.5l4.5 4.5L16 7.5M12 16l1 1 9.5-9.5',
  rename: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  plugin: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',
  folder: 'M3 6h6l2 2h10v11H3z',
  first: 'M10 8l3-2v12M10 18h6',
  doHere: 'M20 5v7a3 3 0 0 1-3 3H5M9 11l-4 4 4 4',
}

const DENY: PermissionActionInput = { kind: 'deny', label: 'Deny', icon: ICONS.close, iconOnly: true }

export const PERMISSION_EXAMPLE_INPUT: PermissionInput = {
  kind: 'permission',
  lead: 'Claude wants to',
  verb: 'run a command',
  path: null,
  detail: 'npm install --save-dev vitest',
  hasPlan: false,
  more: null,
  notes: [],
  revising: false,
  actions: [
    { kind: 'allow', label: 'Allow', icon: null, primary: true },
    { kind: 'allowForChat', label: 'Allow for this chat', title: 'Allow for this chat\nAlso allow requests like this for the rest of the chat', icon: ICONS.always, iconOnly: true },
    DENY,
  ],
}

const LONG_DETAIL = `${'cat package.json && echo "a command with a very long line that goes on and on"\n'.repeat(30)}…`

export const PERMISSION_FIXTURES_INPUT: readonly PermissionInput[] = [
  // A long detail, folded.
  { ...PERMISSION_EXAMPLE_INPUT, detail: LONG_DETAIL, more: { label: 'Show all 2,400 characters', expanded: false } },
  // Unfolded again.
  { ...PERMISSION_EXAMPLE_INPUT, detail: LONG_DETAIL, more: { label: 'Show less', expanded: true } },
  // An edit outside the project, with its notes.
  {
    ...PERMISSION_EXAMPLE_INPUT,
    verb: 'edit a file outside this project',
    path: '/etc/hosts',
    detail: null,
    notes: [
      { key: 'outside', text: "Tinkr can't show this change as a diff afterwards, or undo it. Allowing it for this chat covers /etc and what's in it." },
      { key: 'grant', text: '"Allow this folder for this chat": Allow edits anywhere in /etc for the rest of the chat' },
    ],
  },
  // An app change with every answer a request can have.
  {
    ...PERMISSION_EXAMPLE_INPUT,
    verb: 'change a setting',
    detail: 'appearance.theme = "dark"',
    notes: [{ key: 'app', text: 'Takes effect at once.' }],
    actions: [
      { kind: 'allow', label: 'Allow', icon: null, primary: true },
      { kind: 'allowForChat', label: 'Allow other settings', icon: ICONS.always, iconOnly: true },
      { kind: 'allowPlugin', label: 'Allow this plugin', icon: ICONS.plugin, iconOnly: true },
      { kind: 'allowAnyFolder', label: 'Allow files in any folder for this chat', icon: ICONS.folder, iconOnly: true },
      DENY,
    ],
  },
  // A plan (its text is in the plan port), with auto mode.
  {
    ...PERMISSION_EXAMPLE_INPUT,
    kind: 'plan',
    verb: 'carry out this plan',
    detail: null,
    hasPlan: true,
    actions: [
      { kind: 'approveAuto', label: 'Approve (auto)', title: 'Approve and use auto mode', icon: null, primary: true },
      { kind: 'approve', label: 'Approve, and ask before each edit', icon: ICONS.check, iconOnly: true },
      { kind: 'revise', label: 'Revise', title: 'Revise\nSay what to change in the plan', icon: ICONS.rename, iconOnly: true },
      { kind: 'reject', label: 'Reject', icon: ICONS.close, iconOnly: true },
    ],
  },
  // A plan without its text, then one being sent back.
  {
    ...PERMISSION_EXAMPLE_INPUT,
    kind: 'plan',
    verb: 'carry out this plan',
    detail: null,
    hasPlan: false,
    notes: [{ key: 'plan-missing', text: "The plan's text wasn't included; see Claude's reply above." }],
    actions: [
      { kind: 'approveEdits', label: 'Approve (edits)', title: 'Approve, and let edits through without asking', icon: null, primary: true },
      { kind: 'reject', label: 'Reject', icon: ICONS.close, iconOnly: true },
    ],
  },
  {
    ...PERMISSION_EXAMPLE_INPUT,
    kind: 'plan',
    verb: 'carry out this plan',
    detail: null,
    hasPlan: true,
    revising: true,
    actions: [
      { kind: 'cancel', label: 'Cancel', icon: null },
      { kind: 'sendChanges', label: 'Send changes', icon: null, primary: true, disabled: true },
    ],
  },
  // Starting chats: the chats are in the form port.
  {
    kind: 'start',
    lead: 'Claude wants to',
    verb: 'start 2 chats',
    path: null,
    detail: null,
    hasPlan: false,
    more: null,
    notes: [{ key: 'app', text: 'They run at the same time.' }],
    revising: false,
    actions: [
      { kind: 'start', label: 'Start all 2', icon: null, primary: true },
      { kind: 'startFirst', label: 'Start only the first', icon: ICONS.first, iconOnly: true },
      { kind: 'doHere', label: 'Do it here', title: "Do it here\nDon't start a chat: do the work in this one", icon: ICONS.doHere, iconOnly: true },
      DENY,
    ],
  },
]

;(permissionContract as { example: PermissionVM }).example = permissionVM(PERMISSION_EXAMPLE_INPUT, inert)
;(permissionContract as { fixtures?: readonly PermissionVM[] }).fixtures = PERMISSION_FIXTURES_INPUT.map((i) => permissionVM(i, inert))

// ---- Tinkr's own skin --------------------------------------------------------------------

/** The card as Tinkr draws it, written as a template (the classes PermissionCard.vue uses). */
export const PERMISSION_TEMPLATE = `
<div class="card pending" tk-bind="root">
  <div class="head"><span>{{ lead }} <strong tk-bind="verb"></strong></span></div>
  <div tk-if="path" class="path">{{ path }}</div>
  <div class="plan" tk-class:none="!hasPlan"><tk-port name="plan"></tk-port></div>
  <div tk-if="detail" class="detail" tk-bind="detail.body"></div>
  <button tk-if="more" class="tk-button more" tk-bind="more.button"></button>
  <tk-port name="form"></tk-port>
  <p tk-for="n in notes" class="note">{{ n.text }}</p>
  <tk-port name="revise"></tk-port>
  <div class="tk-actions" tk-class:send="revising">
    <button tk-for="a in actions" class="act" tk-bind="a.button" tk-attr:data-kind="a.kind" tk-class:tk-button="!a.iconOnly" tk-class:tk-icon-button="a.iconOnly" tk-class:primary="a.primary" tk-class:icon-only="a.iconOnly"><tk-icon tk-if="a.icon" tk-bind="a.icon" class="act-icon"></tk-icon></button>
  </div>
</div>
`

export const PERMISSION_CSS = `
.card.pending { border: 1px solid var(--tk-accent); border-radius: var(--tk-radius); padding: 8px 12px; background: var(--tk-surface); display: flex; flex-direction: column; gap: 6px; }
.head { display: flex; gap: 8px; }
.head span:first-child { flex: 1; }
.note { margin: 0; font-size: calc(12.5px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.path { font-family: var(--tk-font-mono); font-size: calc(12.5px * var(--tk-text-scale)); overflow-wrap: anywhere; }
.detail { font-family: var(--tk-font-mono, inherit); font-size: 0.92em; margin: 0; padding: 6px 8px; background: var(--tk-code-bg); border-radius: var(--tk-radius-sm); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 200px; overflow-y: auto; }
.plan { max-height: 50vh; overflow-y: auto; overflow-wrap: anywhere; }
.plan.none { display: none; }
.more { align-self: flex-start; }
.send { justify-content: flex-end; }
.act[data-kind='cancel'] { padding: 0 8px; border: 0; background: none; color: var(--tk-text-muted); font-size: calc(12.5px * var(--tk-text-scale)); }
.act[data-kind='cancel']:hover { color: var(--tk-text); }
/* An icon button keeps its word for a skin that shows it, and for nobody else: the name is the aria-label. */
.act.icon-only { font-size: 0; }
.act[data-tk-state='checking'] { cursor: progress; }
.act-icon { width: 16px; height: 16px; }
`

export const permissionDefaultSkin: SkinDef<PermissionVM> = {
  id: 'default',
  target: 'view:permission',
  provider: 'tinkr',
  contract: '1',
  css: PERMISSION_CSS,
  template: compileTemplate(PERMISSION_TEMPLATE, permissionContract, { file: 'permission (Tinkr)' }),
}

export const permissionTarget: SkinTarget<PermissionVM> = {
  contract: permissionContract,
  defaultSkin: permissionDefaultSkin,
  events: ['click'],
}
