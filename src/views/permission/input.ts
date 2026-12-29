// The permission card's pure helpers (docs/design/skins-3.1.0.md §6.3): what it says, which
// answers it offers and what each one does, from the request and a few store values. No Vue,
// stores or Tauri, so they are tested without a page (test/skinPermission.test.ts).
// PermissionCard.vue and StartChatCard.vue use them for their own markup and for the
// view-model a skin draws (kit/skin/targets/permission.ts).

import type { PermissionDecision } from '../../agent/types'
import type { PermissionActionInput, PermissionActionKind, PermissionInput } from '../../kit/skin/targets/permission'
import type { ChatMessage } from '../../stores/chat'

export type PermissionRequest = NonNullable<ChatMessage['permission']>

/** Longer than this, what's being approved starts shortened. */
export const SHORT = 2000

// A memory is shown whole: it is short, and every agent reads it afterwards. So is a
// change to a chat project: no file in a list to be copied in may be out of sight.
const WHOLE = ['mcp__tinkr__memory_', 'mcp__tinkr__change_project']

const EDIT_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']

export const isPlan = (r: PermissionRequest) => r.plan !== undefined
export const isEdit = (r: PermissionRequest) => EDIT_TOOLS.includes(r.toolName)

/** What is being approved, whole. */
export const fullDetail = (r: PermissionRequest) => r.detail ?? r.summary

/** The detail starts shortened (it is long, and not one that must be read whole). */
export const isLongDetail = (r: PermissionRequest) => fullDetail(r).length > SHORT && !WHOLE.some((t) => r.toolName.startsWith(t))

/** What of the detail is shown now. */
export function shownDetail(r: PermissionRequest, showAll: boolean): string {
  const full = fullDetail(r)
  return isLongDetail(r) && !showAll ? `${full.slice(0, SHORT)}…` : full
}

/** "Show all 12,345 characters", or "Show less". */
export const moreLabel = (r: PermissionRequest, showAll: boolean) => (showAll ? 'Show less' : `Show all ${fullDetail(r).length.toLocaleString()} characters`)

/** What Claude wants to do, to finish "Claude wants to ...". */
export function permissionVerb(r: PermissionRequest): string {
  if (r.appChange) return r.appChange.verb
  const edit = r.pluginEdit
  if (edit) return edit.plugin ? `edit the plugin ${edit.plugin}` : "edit a file in Tinkr's plugins folder"
  if (isPlan(r)) return 'carry out this plan'
  if (r.outsideEdit) return 'edit a file outside this project'
  if (isEdit(r)) return `edit ${r.summary}`
  switch (r.toolName) {
    case 'Bash':
    case 'PowerShell':
    // The other agents' names for it (ACP's kinds, and Grok's own tool names).
    case 'execute':
    case 'run_terminal_command':
      return 'run a command'
    case 'edit':
    case 'write':
    case 'search_replace':
      return 'change a file'
    case 'read':
      return 'read a file'
    case 'other':
      return 'use a tool'
    case 'WebFetch':
      return 'fetch a web page'
    case 'WebSearch':
      return 'search the web'
    default:
      return `use ${r.toolName}`
  }
}

/** What "Allow for this chat" covers, for its tooltip. */
export function allowForChatHint(r: PermissionRequest): string {
  if (r.grant) return r.grant.note
  if (r.appChange) return r.appChange.allowHint ?? 'Allow other ordinary setting changes for the rest of the chat'
  if (r.pluginEdit) return 'Allow edits to this plugin for the rest of the chat'
  const outside = r.outsideEdit
  if (outside) return `Allow edits anywhere in ${outside.folder} for the rest of the chat`
  if (isEdit(r)) return "Allow edits to this folder's files for the rest of the chat"
  return 'Also allow requests like this for the rest of the chat'
}

export const allowForChatLabel = (r: PermissionRequest) => (r.outsideEdit ? 'Allow this folder for this chat' : (r.grant?.label ?? 'Allow for this chat'))

/** Whether the card offers "Allow for this chat" (an agent that can, or a change Tinkr remembers). */
export function offersForChat(r: PermissionRequest, allModes: boolean): boolean {
  return (allModes || !!r.appChange?.kept || !!r.grant) && !r.appChange?.once && !(r.outsideEdit && !r.outsideEdit.folder)
}

/** The file an edit outside the project would change. */
export const outsidePath = (r: PermissionRequest) => r.outsideEdit?.path ?? null

/** Whether the card shows a detail at all (a plan shows its text instead). */
export const hasDetail = (r: PermissionRequest) => !isPlan(r) && !!(r.detail || (r.summary && !r.outsideEdit))

/** The notes under the detail, while the request is pending. */
export function permissionNotes(r: PermissionRequest): { key: string; text: string }[] {
  const out: { key: string; text: string }[] = []
  if (isPlan(r) && !r.plan) out.push({ key: 'plan-missing', text: "The plan's text wasn't included; see Claude's reply above." })
  if (r.outsideEdit && r.state === 'pending') {
    const folder = r.outsideEdit.folder
    out.push({
      key: 'outside',
      text: `Tinkr can't show this change as a diff afterwards, or undo it.${folder ? ` Allowing it for this chat covers ${folder} and what's in it.` : ''}`,
    })
  }
  if (r.pluginEdit && r.state === 'pending') {
    out.push({
      key: 'plugin',
      text: "Plugin code runs inside Tinkr, with access to your files, terminals and Claude. A plugin that's on reloads as soon as it's saved, before you review the change.",
    })
  }
  if (r.grant) out.push({ key: 'grant', text: `"${r.grant.label}": ${r.grant.note}` })
  if (r.appChange?.note && r.state === 'pending') out.push({ key: 'app', text: r.appChange.note })
  return out
}

/** Store values the card's answers depend on. */
export interface PermissionContext {
  agentLabel: string
  /** The folded detail is shown whole. */
  showAll: boolean
  /** The agent can be put in auto mode by approving a plan. */
  autoAvailable: boolean
  /** The agent has every mode, so "Allow for this chat" is offered. */
  allModes: boolean
}

const ICON = {
  check: 'M5 12.5l4.5 4.5L19 7.5',
  close: 'M6 6l12 12M18 6L6 18',
  always: 'M2 12.5l4.5 4.5L16 7.5M12 16l1 1 9.5-9.5',
  rename: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  plugin: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',
  alwaysTool: 'M12 3l7 3v5c0 5-3 8.5-7 10-4-1.5-7-5-7-10V6zM8.5 12l2.5 2.5 4.5-5',
  folder: 'M3 6h6l2 2h10v11H3z',
  first: 'M10 8l3-2v12M10 18h6',
  doHere: 'M20 5v7a3 3 0 0 1-3 3H5M9 11l-4 4 4 4',
}

const deny = (label = 'Deny'): PermissionActionInput => ({ kind: label === 'Deny' ? 'deny' : 'reject', label, icon: ICON.close, iconOnly: true })

/** The answers a pending request offers, in the order the card draws them. */
export function permissionActions(r: PermissionRequest, ctx: PermissionContext): PermissionActionInput[] {
  if (isPlan(r)) {
    if (r.revising !== undefined) {
      return [
        { kind: 'cancel', label: 'Cancel', icon: null },
        { kind: 'sendChanges', label: 'Send changes', icon: null, primary: true, disabled: !r.revising.trim() },
      ]
    }
    return [
      ctx.autoAvailable
        ? { kind: 'approveAuto', label: 'Approve (auto)', title: 'Approve and use auto mode', icon: null, primary: true }
        : { kind: 'approveEdits', label: 'Approve (edits)', title: 'Approve, and let edits through without asking', icon: null, primary: true },
      { kind: 'approve', label: 'Approve, and ask before each edit', icon: ICON.check, iconOnly: true },
      { kind: 'revise', label: 'Revise', title: 'Revise\nSay what to change in the plan', icon: ICON.rename, iconOnly: true },
      deny('Reject'),
    ]
  }
  const out: PermissionActionInput[] = [{ kind: 'allow', label: 'Allow', icon: null, primary: true }]
  if (offersForChat(r, ctx.allModes)) {
    const label = allowForChatLabel(r)
    out.push({ kind: 'allowForChat', label, title: `${label}\n${allowForChatHint(r)}`, icon: ICON.always, iconOnly: true })
  }
  const plugin = r.appChange?.allowPlugin
  if (plugin) out.push({ kind: 'allowPlugin', label: plugin, title: `${plugin}\nIncluding ones with other inputs, until the plugin reloads.`, icon: ICON.plugin, iconOnly: true })
  const always = r.appChange?.allowAlways?.label
  if (always) out.push({ kind: 'allowAlways', label: always, title: `${always}\nWith any inputs, in every chat, until you turn it off in Settings › Plugins.`, icon: ICON.alwaysTool, iconOnly: true })
  if (r.anyFolder) {
    out.push({
      kind: 'allowAnyFolder',
      label: 'Allow files in any folder for this chat',
      title: 'Allow files in any folder for this chat\nStop asking about files in other folders for the rest of the chat. Commands are still asked about, and so are settings folders such as .git, other sensitive files and plugins.',
      icon: ICON.folder,
      iconOnly: true,
    })
  }
  out.push(deny())
  return out
}

/** The VM's input for a pending permission request or plan. */
export function permissionInput(r: PermissionRequest, ctx: PermissionContext): PermissionInput {
  const plan = isPlan(r)
  const long = !plan && isLongDetail(r)
  return {
    kind: plan ? 'plan' : 'permission',
    lead: `${ctx.agentLabel} wants to`,
    verb: permissionVerb(r),
    path: outsidePath(r),
    detail: hasDetail(r) ? shownDetail(r, ctx.showAll) : null,
    hasPlan: plan && !!r.plan,
    more: long ? { label: moreLabel(r, ctx.showAll), expanded: ctx.showAll } : null,
    notes: permissionNotes(r),
    revising: plan && r.revising !== undefined,
    actions: permissionActions(r, ctx),
  }
}

/** What an answer does: the decision to send, or null for one the card handles itself (Revise, Cancel, Send changes). */
export function permissionDecision(kind: PermissionActionKind): { decision: PermissionDecision; onlyFirst?: boolean } | null {
  switch (kind) {
    case 'allow':
    case 'approve':
    case 'start':
      return { decision: 'allow' }
    case 'startFirst':
      return { decision: 'allow', onlyFirst: true }
    case 'allowForChat':
    case 'approveEdits':
      return { decision: 'allowForChat' }
    case 'approveAuto':
      return { decision: 'allowAuto' }
    case 'allowPlugin':
      return { decision: 'allowPlugin' }
    case 'allowAlways':
      return { decision: 'allowAlways' }
    case 'allowAnyFolder':
      return { decision: 'allowAnyFolder' }
    case 'doHere':
      return { decision: 'doHere' }
    case 'deny':
    case 'reject':
      return { decision: 'deny' }
    default:
      return null
  }
}

// ---- starting chats (StartChatCard.vue) --------------------------------------------------

/** The start button's word. */
export function startLabel(chats: number, followUps: number): string {
  if (followUps) return followUps === 1 && chats === 1 ? 'Start both' : 'Start all'
  return chats > 1 ? `Start all ${chats}` : 'Start'
}

/** The answers to a request to start chats. */
export function startActions(chats: number, followUps: number): PermissionActionInput[] {
  const out: PermissionActionInput[] = [{ kind: 'start', label: startLabel(chats, followUps), icon: null, primary: true }]
  if (followUps) out.push({ kind: 'startFirst', label: 'Start only the first', icon: ICON.first, iconOnly: true })
  out.push({ kind: 'doHere', label: 'Do it here', title: "Do it here\nDon't start a chat: do the work in this one", icon: ICON.doHere, iconOnly: true })
  out.push(deny())
  return out
}

/** The VM's input for the card that starts chats; the chats themselves are the `form` port. */
export function startChatInput(r: PermissionRequest, ctx: { agentLabel: string; chats: number; followUps: number }): PermissionInput {
  return {
    kind: 'start',
    lead: `${ctx.agentLabel} wants to`,
    verb: r.appChange!.verb,
    path: null,
    detail: null,
    hasPlan: false,
    more: null,
    notes: r.appChange?.note ? [{ key: 'app', text: r.appChange.note }] : [],
    revising: false,
    actions: startActions(ctx.chats, ctx.followUps),
  }
}
