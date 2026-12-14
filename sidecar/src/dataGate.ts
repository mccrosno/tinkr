// Whether a call to a shared-memory or past-chat tool may run. One copy for every agent,
// reached through `gateTinkrTool` (tinkrGate.ts).
//
// What is asked:
//                                   manual             auto               plan      bypass
//   memory_search, memory_read      free               free               free      free
//   chats, this project             free               free               free      free
//   chats of the chat project       free               free               free      free
//   chats, another project          ask (chat grant)   ask (chat grant)   ask       free
//   new memory, nothing outside     free               free               refused   free
//   new memory, outside content     ask (chat grant)   ask (chat grant)   refused   free
//   replace or delete a memory      ask (chat grant)   free if nothing    refused   free
//                                                      outside, else ask
//
// "Chat grant": the card offers "allow memory changes for the rest of the chat", and one
// yes covers every memory change in it after that. With "Save memories automatically" off,
// every new memory is asked about, in every mode (Plan still refuses).
//
// A call that changes something, or reaches another project, runs only on a one-time
// approval holding what was checked here (`DataAsk`): the handler runs that, never the
// arguments it was called with. Whatever `approval` the agent sent is thrown away.
// Anything that can't be checked is refused.

import type { ChatProjectContext, ChatProjectEntry } from '../../shared/chatProject'
import type { MemoryScope } from '../../shared/memory'
import type { AppChange, PermissionDecision, SharedAccess } from '../../shared/protocol'
import { findProjectEntry, inChatProject, projectsOf } from './chatProject'
import { allChats, chatProject as whoseChat, folderLabel } from './chats/sources'
import { dataToolName, switchedOn } from './dataNames'
import type { DataAsk, MergedMemory, SaveInput } from './dataTypes'
import type { Grants } from './grants'
import { findMemory, projectOf, versionOf } from './memory/store'
import { checkSave } from './memory/tools'
import type { Gated } from './tinkrGate'

/** What one turn's data calls are judged by. Without it, none run. */
export interface DataAccess {
  /** The user's switches. */
  shared: SharedAccess
  /** Tinkr's config folder. */
  configDir: string
  /** Has this chat read content from outside the project? */
  outside: () => boolean
  /** False for an agent whose reading Tinkr can't see all of: the card says so. */
  seesAll: boolean
  /**
   * The chat project the turn is in, checked (`checkChatProject`); left out = none. Its
   * memories are reachable, and its chats free to read. Only the request sets it, never a call.
   */
  chatProject?: ChatProjectContext
  /** Every chat project's name and chats, checked: lets a search be held to one project. */
  projects?: ChatProjectEntry[]
}

export interface DataGate {
  turnId: string
  data?: DataAccess
  askUser(card: { toolName: string; summary: string; detail: string; appChange: AppChange }): Promise<PermissionDecision | 'cancelled'>
  approvals: { data(turnId: string, ask: DataAsk): string }
  grants: Grants
  session: () => string | null
  /** The chat's folder; left out in a chat without one. */
  project?: string
  planning: boolean
  bypass?: boolean
  /** The chat is in Auto: changes to memories are asked about only if the chat has read outside content. */
  auto?: boolean
}

const DECLINED = 'The user declined this in Tinkr.'
const PLANNING = "This chat is in plan mode: don't save or delete memories until the user approves your plan."
/** "For this chat" for changes to shared memories. */
const MEMORY_GRANT = { kind: 'tinkr', key: 'memory:write', label: 'Save, replace and delete shared memories' } as const
/** "For this chat" for other projects' chats. */
const ALL_CHATS = { kind: 'tinkr', key: 'chats:all', label: 'Search and read past chats of every project' } as const

/** Characters that don't show, or reorder what does: written out, so nothing is approved unseen. */
// A lone U+FE0F after an emoji is left alone: it only picks the colored form.
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028-\u202e\p{Default_Ignorable_Code_Point}]/gu
export const visible = (text: string) =>
  text.replace(HIDDEN, (c, at: number) => (c === '\ufe0f' && /\p{Extended_Pictographic}$/u.test(text.slice(0, at)) ? c : `\\u{${c.codePointAt(0)!.toString(16)}}`))

const scopeName = (scope: MemoryScope, data: DataAccess) =>
  scope === 'global'
    ? 'global (every project)'
    : scope === 'chat-project'
      ? `the chat project "${data.chatProject?.name ?? ''}" (its chats in every folder)`
      : 'this project (the open folder)'

/** What the chat reaches: its folder, and its chat project's memories. */
const reachOf = (gate: DataGate, data: DataAccess) => ({ project: gate.project, chatProject: data.chatProject?.id })

/**
 * Ask about a change to a memory. "Allow for the rest of the chat" covers every memory
 * change in it from then on, so a chat that saves several is asked once.
 */
async function askMemory(gate: DataGate, toolName: string, summary: string, detail: string, verb: string, note: string): Promise<Gated | null> {
  const session = gate.session()
  if (session && gate.grants.has(session, MEMORY_GRANT)) return null
  const answer = await gate.askUser({
    toolName,
    summary: visible(summary),
    detail: visible(detail),
    appChange: { verb, once: false, askInAuto: true, kept: true, note, allowHint: 'Allow memory changes for the rest of the chat' },
  })
  if (answer === 'cancelled') return { stopped: true }
  if (answer !== 'allow' && answer !== 'allowForChat') return { refused: DECLINED }
  if (answer === 'allowForChat' && session) gate.grants.add(session, MEMORY_GRANT)
  return null
}

function readOutside(data: DataAccess) {
  try {
    return data.outside() !== false
  } catch {
    return true
  }
}

async function gateSave(toolName: string, args: Record<string, unknown>, gate: DataGate, data: DataAccess): Promise<Gated> {
  if (gate.planning) return { refused: PLANNING }
  // An empty id or scope is an agent's way of leaving it out.
  const given = Object.fromEntries(Object.entries(args).filter(([key, value]) => value !== null && !((key === 'id' || key === 'scope') && value === '')))
  const checked = checkSave(given)
  if ('error' in checked) return { refused: checked.error }
  let input: SaveInput = checked
  const approved = (ask: DataAsk): Gated => ({ input: { ...(ask as Extract<DataAsk, { tool: 'memory_save' }>).input, approval: gate.approvals.data(gate.turnId, ask) } })

  // Notes folded into this one are deleted with it: the user sees each, and the same question covers the lot.
  const merged: MergedMemory[] = []
  const mergeDetail: string[] = []
  for (const id of input.mergeIds ?? []) {
    const note = await findMemory(data.configDir, reachOf(gate, data), id)
    if (!note) return { refused: `There is no memory "${id}" that this chat can reach.` }
    merged.push({ id: note.id, expected: versionOf(note) })
    mergeDetail.push('', `----- Merged in, then deleted: [${note.id}] (${scopeName(note.scope, data)}) -----`, `Title: ${note.title}`, `Description: ${note.description}`, '', note.body)
  }
  const withMerged = (ask: Extract<DataAsk, { tool: 'memory_save' }>): DataAsk => (merged.length ? { ...ask, merged } : ask)

  if (input.id !== undefined) {
    const old = await findMemory(data.configDir, reachOf(gate, data), input.id)
    if (!old) return { refused: `There is no memory "${input.id}" that this chat can reach.` }
    // A replaced memory keeps its scope (so none is passed on) unless `move_to` says another.
    const moving = input.moveTo !== undefined && input.moveTo !== old.scope
    if (moving && input.moveTo === 'project' && !projectOf(gate.project)) return { refused: 'This chat has no project folder, so nothing can be moved to project memories.' }
    if (moving && input.moveTo === 'chat-project' && !data.chatProject) return { refused: 'This chat is not in a chat project, so it has no chat-project memories.' }
    const { scope: _, moveTo, ...kept } = input
    input = moving ? { ...kept, moveTo } : kept
    const detail = [
      `Memory: ${old.id}`,
      `Scope: ${scopeName(old.scope, data)}${moving ? ` -> moved to ${scopeName(input.moveTo!, data)}` : ''}`,
      `Title: ${input.title}`,
      `Description: ${input.description === undefined ? `(unchanged) ${old.description}` : input.description}`,
      '',
      'New content:',
      input.content,
      '',
      '----- What it replaces -----',
      `Title: ${old.title}`,
      `Description: ${old.description}`,
      '',
      old.body,
      ...mergeDetail,
    ].join('\n')
    // Bypass asks nothing. Auto asks only if the chat read something that could have told the agent what to write; manual always asks.
    const outside = readOutside(data)
    if (!gate.bypass && (outside || !gate.auto)) {
      const verb = merged.length ? 'merge shared memories' : moving ? 'move a shared memory' : 'replace a shared memory'
      const note = `${outside ? `${why(data)} ` : ''}Every agent is given saved memories in later chats.${merged.length ? " The merged memories are deleted, which can't be undone." : ''}`
      const refused = await askMemory(gate, toolName, input.title, detail, verb, note)
      if (refused) return refused
    }
    return approved(withMerged({ tool: 'memory_save', input, expected: versionOf(old) }))
  }

  const own = projectOf(gate.project)
  const scope = input.scope ?? (own ? 'project' : 'global')
  if (scope === 'project' && !own)
    return { refused: `This chat has no project folder, so it can't save project memories. Use scope "global"${data.chatProject ? ' or "chat-project"' : ''}.` }
  if (scope === 'chat-project' && !data.chatProject)
    return { refused: 'This chat is not in a chat project, so it has no chat-project memories. Use scope "project" (the open folder) or "global".' }
  input = { ...input, scope }
  const outside = readOutside(data)
  // Bypass asks nothing about what a chat read; the user's own "ask about every memory" still holds.
  // A save that merges deletes notes, so it is asked about like a replacement: bypass asks nothing, Auto only after outside content.
  const deleting = merged.length > 0
  if (deleting ? !gate.bypass && (outside || !gate.auto) : (outside && !gate.bypass) || !data.shared.autoSave) {
    const detail = [`Title: ${input.title}`, `Scope: ${scopeName(scope, data)}`, `Description: ${input.description ?? ''}`, '', 'Content:', input.content, ...mergeDetail].join('\n')
    const reason = outside ? why(data) : deleting ? "Merging deletes the merged memories, which can't be undone." : 'Saving memories automatically is off in Settings, so every new one is asked about.'
    const refused = await askMemory(gate, toolName, input.title, detail, deleting ? 'merge shared memories into a new one' : 'save a shared memory', `${reason} Every agent is given saved memories in later chats.`)
    if (refused) return refused
  }
  return approved(withMerged({ tool: 'memory_save', input }))
}

/** Why a save is asked about. */
const why = (data: DataAccess) =>
  data.seesAll
    ? 'This chat has read content from outside the project (such as the web, other folders, plugins, past chats or attachments), which could have told the agent what to write.'
    : "Tinkr can't see everything this agent reads, so it can't tell whether something from outside the project told it what to write."

async function gateDelete(toolName: string, args: Record<string, unknown>, gate: DataGate, data: DataAccess): Promise<Gated> {
  if (gate.planning) return { refused: PLANNING }
  const id = typeof args.id === 'string' ? args.id : ''
  const old = id ? await findMemory(data.configDir, reachOf(gate, data), id) : null
  if (!old) return { refused: `There is no memory "${id}" that this chat can reach.` }
  const detail = [`Memory: ${old.id}`, `Scope: ${scopeName(old.scope, data)}`, `Title: ${old.title}`, `Description: ${old.description}`, '', old.body].join('\n')
  // As for replacing one: bypass asks nothing, auto asks only after outside content, manual always. It can't be undone.
  const outside = readOutside(data)
  if (!gate.bypass && (outside || !gate.auto)) {
    const refused = await askMemory(gate, toolName, old.title, detail, 'delete a shared memory', `${outside ? `${why(data)} ` : ''}It can't be undone.`)
    if (refused) return refused
  }
  return { input: { id: old.id, approval: gate.approvals.data(gate.turnId, { tool: 'memory_delete', id: old.id, expected: versionOf(old) }) } }
}

/** Another project's chats: covered by bypass or an earlier "for this chat", else asked. */
async function otherProjects(gate: DataGate, toolName: string, summary: string, detail: string, verb: string): Promise<Gated | null> {
  const session = gate.session()
  if (gate.bypass || (session && gate.grants.has(session, ALL_CHATS))) return null
  const answer = await gate.askUser({
    toolName,
    summary: visible(summary),
    detail: visible(detail),
    appChange: {
      verb,
      once: false,
      askInAuto: true,
      kept: true,
      note: "This reaches past conversations outside this project. What is found is sent to this chat's model.",
      allowHint: 'Allow searching and reading past chats of every project for the rest of the chat',
    },
  })
  if (answer === 'cancelled') return { stopped: true }
  if (answer !== 'allow' && answer !== 'allowForChat') return { refused: DECLINED }
  const id = gate.session()
  if (answer === 'allowForChat' && id) gate.grants.add(id, ALL_CHATS)
  return null
}

async function gateSearch(toolName: string, args: Record<string, unknown>, gate: DataGate): Promise<Gated> {
  const { all_projects: wanted, ...rest } = args
  // A named project: the chat's own is free; another's is asked about, as every project is.
  const named = typeof rest.project === 'string' && rest.project.trim() ? findProjectEntry(projectsOf(gate.data?.projects, gate.data?.chatProject), rest.project) : undefined
  if (typeof named === 'string') return { refused: named }
  const elsewhere = named && named.id !== gate.data?.chatProject?.id ? named : undefined
  // Anything but a clear "no" is treated, and asked about, as every project.
  const everyProject = !(wanted === undefined || wanted === null || wanted === false)
  if (!everyProject && !elsewhere) return { input: rest }
  const input: Record<string, unknown> = everyProject ? { ...rest, all_projects: true } : { ...rest }
  const query = typeof input.query === 'string' ? input.query : ''
  const where = everyProject ? 'every project' : `the project "${elsewhere!.name}"`
  const detail = [`Search for: ${query || '(recent chats)'}`, `In: ${where}`, ...(typeof args.agent === 'string' ? [`Only chats with: ${args.agent}`] : [])].join('\n')
  const refused = await otherProjects(gate, toolName, query || 'recent chats', detail, everyProject ? "search every project's past chats" : `search the past chats of the project "${elsewhere!.name}"`)
  return refused ?? { input: { ...input, approval: gate.approvals.data(gate.turnId, { tool: 'chats_search', input }) } }
}

async function gateRead(toolName: string, input: Record<string, unknown>, gate: DataGate): Promise<Gated> {
  const id = typeof input.chat_id === 'string' ? input.chat_id : ''
  const where = id ? await whoseChat(id, gate.project) : null
  if (where === null) return { refused: 'There is no past chat with that id. Use chats_search to find one.' }
  // This folder's chats, and the chat project's in any folder. The list is the request's, never the call's.
  if (where === 'current' || inChatProject(gate.data?.chatProject, id)) return { input }
  const chat = (await allChats()).find((c) => c.id === id)
  const title = chat?.title ?? id
  const detail = [`Chat: ${title}`, `Folder: ${chat ? folderLabel(chat) : 'unknown'}`, `Agent: ${chat?.agent ?? 'unknown'}`, `Id: ${id}`].join('\n')
  const refused = await otherProjects(gate, toolName, title, detail, 'read a past chat from another project')
  return refused ?? { input: { ...input, approval: gate.approvals.data(gate.turnId, { tool: 'chats_read', input }) } }
}

/** `toolName` is the full name, "mcp__tinkr__<tool>". */
export async function gateDataTool(toolName: string, given: Record<string, unknown>, gate: DataGate): Promise<Gated> {
  const name = dataToolName(toolName)
  const data = gate.data
  if (!name || !data || !switchedOn(name, data.shared)) return { refused: "That tool isn't available in this chat." }
  // Only the gate may fill this in.
  const { approval: _, ...args } = given && typeof given === 'object' ? given : {}
  try {
    if (name === 'memory_save') return await gateSave(toolName, args, gate, data)
    if (name === 'memory_delete') return await gateDelete(toolName, args, gate, data)
    if (name === 'chats_search') return await gateSearch(toolName, args, gate)
    if (name === 'chats_read') return await gateRead(toolName, args, gate)
    return { input: args }
  } catch (e) {
    return { refused: `Tinkr couldn't check that call, so it didn't run: ${e instanceof Error ? e.message : String(e)}` }
  }
}
