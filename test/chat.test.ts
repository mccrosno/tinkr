import { chatChain } from '../src/app/chatChain'
import type { SavedTask } from '../shared/protocol'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import type { AgentEvent, AgentProvider, BranchKind, ChatBranch, ChatSummary, HistoryItem, ModelOption, PermissionDecision, SendOptions, SlashCommandInfo, UsageReport } from '../src/agent/types'
import type { ChatMode } from '../src/agent/types'
import { opensOnChange, prefs } from '../src/app/preferences'
import { useSettings } from '../src/stores/settings'
import { formatPrompt, parsePrompt, type CodeRef } from '../src/chat/refs'
import type { FileEvent } from '../src/stores/chat'
import { taskSteps } from '../src/app/tasksTool'
import { toAgentEvent } from '../src/agent/claudeSidecar'
import { KEY_DEFAULT_MODE, useChat } from '../src/stores/chat'
import { useNotifications } from '../src/stores/notifications'
import { createApi } from '../src/plugins/host'
import { usePlugins } from '../src/stores/plugins'
import { useSlash } from '../src/stores/slash'
import { submitComposer } from '../src/app/composer'
import { registerSlashCommands } from '../src/builtins/slash'
import { useAgentStatus } from '../src/app/agentStatus'
import { chatLinks } from '../src/app/chatTree'
import { worktreeRecords } from '../src/app/worktreeRecords'
import { parseHelperReplies } from '../src/chat/helperReply'
import { useAgentAccounts } from '../src/stores/agentAccounts'

/** A provider the test drives by hand. */
class FakeProvider implements AgentProvider {
  id = 'fake'
  label = 'Fake'
  sent: ({ sessionId: string | null; text: string; turnId: string } & SendOptions)[] = []
  /** History the fake "stores", per folder (undefined cwd = chats without a folder). */
  chats = new Map<string | undefined, ChatSummary[]>()
  transcripts = new Map<string, HistoryItem[]>()
  historyCalls: string[] = []
  aborted: string[] = []
  answers: [string, PermissionDecision][] = []
  pluginAnswers: [string, { text: string; isError: boolean; image?: { mediaType: string; data: string } }][] = []
  private listener: (e: AgentEvent) => void = () => {}
  private n = 0
  emit(e: AgentEvent) {
    this.listener(e)
  }
  onEvent(l: (e: AgentEvent) => void) {
    this.listener = l
    return () => {}
  }
  async connect() {
    this.emit({ type: 'connected' })
    this.emit({ type: 'status', cli: { state: 'ok', path: '/claude', version: '2.1.331' }, auth: { state: 'subscription', plan: 'Claude Pro' }, models: MODELS })
  }
  async listAgents() {
    return [{ id: 'codex' as const, installed: true, install: 'npm i', signIn: 'codex login' }, { id: 'grok' as const, installed: false, install: 'irm', signIn: 'grok login' }]
  }
  loggedOut: string[] = []
  async getAgentAccount(agent: string) {
    return this.loggedOut.includes(agent) ? { loggedIn: false } : { loggedIn: true, plan: 'ChatGPT Plus' }
  }
  revoked: unknown[] = []
  async revokeGrant(sessionId: string, grantId?: string) {
    this.revoked.push([sessionId, grantId])
  }
  async getAgentUsage() {
    return { limits: [{ label: 'Week', used: 40, resetsAt: null }], notes: [] }
  }
  async resetAgentLimits() {
    return 'reset' as const
  }
  async logOutAgent(agent: string) {
    this.loggedOut.push(agent)
  }
  async refreshStatus() {}
  modeCalls: [string, ChatMode][] = []
  async setMode(turnId: string, mode: ChatMode) {
    this.modeCalls.push([turnId, mode])
  }
  backgrounded: [string, string][] = []
  async backgroundTask(turnId: string, toolUseId: string) {
    this.backgrounded.push([turnId, toolUseId])
  }
  saved: SavedTask[] = []
  async listSubagents() {
    return this.saved
  }
  async send(sessionId: string | null, text: string, options: SendOptions = {}) {
    const turnId = `turn${++this.n}`
    this.sent.push({ sessionId, text, turnId, ...options })
    return turnId
  }
  async listChats(cwd?: string, allFolders = false) {
    this.historyCalls.push(allFolders ? 'list all' : `list ${cwd ?? '-'}`)
    return allFolders ? [...this.chats.values()].flat() : (this.chats.get(cwd) ?? [])
  }
  async loadChat(sessionId: string, cwd?: string) {
    this.historyCalls.push(`load ${sessionId} ${cwd ?? '-'}`)
    const items = this.transcripts.get(sessionId)
    if (!items) throw new Error('no such chat')
    return { items, agent: this.agentOfChat.get(sessionId) }
  }
  agentOfChat = new Map<string, 'codex' | 'grok'>()
  cards = new Map<string, string>()
  async loadCard(sessionId: string, cardId: string) {
    this.historyCalls.push(`card ${sessionId} ${cardId}`)
    return this.cards.get(cardId) ?? null
  }
  async querySqlite() {
    return { columns: [], rows: [] }
  }
  async listAgentModels() {
    return [
      { value: 'default', displayName: 'Default', description: '', efforts: ['low' as const, 'high' as const] },
      { value: 'gpt-x', displayName: 'GPT X', description: '', efforts: ['low' as const, 'high' as const] },
    ]
  }
  async renameChat(sessionId: string, title: string, cwd?: string) {
    this.historyCalls.push(`rename ${sessionId} ${title} ${cwd ?? '-'}`)
    const c = this.chats.get(cwd)?.find((x) => x.sessionId === sessionId)
    if (c) c.title = title
  }
  async deleteChat(sessionId: string, cwd?: string) {
    this.historyCalls.push(`delete ${sessionId} ${cwd ?? '-'}`)
    this.chats.set(cwd, (this.chats.get(cwd) ?? []).filter((x) => x.sessionId !== sessionId))
  }
  branches: [string, string, string][] = []
  branch: ChatBranch = { sessionId: null }
  async branchChat(sessionId: string, messageId: string, how: BranchKind) {
    this.branches.push([sessionId, messageId, how])
    return this.branch
  }
  /** Like the real thing, a stopped turn reports that it ended. */
  endOnAbort = false
  async abort(turnId: string) {
    this.aborted.push(turnId)
    if (this.endOnAbort) this.emit({ type: 'turnFinished', turnId, sessionId: null, outcome: 'aborted', durationMs: 1 })
  }
  /** Messages handed to a running turn, and ids asked back. */
  steered: { turnId: string; messageId: string; text: string }[] = []
  unsteered: string[] = []
  async steer(turnId: string, messageId: string, text: string) {
    this.steered.push({ turnId, messageId, text })
  }
  async unsteer(_turnId: string, messageId: string) {
    this.unsteered.push(messageId)
  }
  /** The answers sent with each question that was answered. */
  questionAnswers: Record<string, string>[] = []
  /** The notes sent with plans that were sent back. */
  planNotes: string[] = []
  async respondToPermission(requestId: string, decision: PermissionDecision, answers?: Record<string, string>, note?: string) {
    this.answers.push([requestId, decision])
    if (note) this.planNotes.push(note)
    if (answers) this.questionAnswers.push(answers)
  }
  async respondToPluginRequest(requestId: string, report: { text: string; isError: boolean; image?: { mediaType: string; data: string } }) {
    this.pluginAnswers.push([requestId, report])
  }
  async getAccount() {
    return { loggedIn: true, apiKeyInEnv: false }
  }
  signIn() {
    return { done: Promise.resolve(), sendCode: () => {}, cancel: () => {} }
  }
  async logOut() {}
  async restart() {}
  mailed: { turnId: string; taskId: string; messageId: string; from: string; text: string }[] = []
  async messageTask(turnId: string, taskId: string, messageId: string, from: string, text: string) {
    this.mailed.push({ turnId, taskId, messageId, from, text })
  }
  stopped: [string, string][] = []
  async stopTask(turnId: string, taskId: string) {
    this.stopped.push([turnId, taskId])
  }
  commands: SlashCommandInfo[] = []
  async listCommands() {
    return this.commands
  }
  async getUsage(): Promise<UsageReport> {
    return { plan: 'max', limitsAvailable: true, windows: [{ label: 'Current session (5 hours)', used: 12, resetsAt: null }] }
  }
  runBackground() {
    return { done: Promise.resolve({ ok: false }), cancel() {} }
  }
  async backgroundFile() {
    return null
  }
  sideQuestions: [string, string | null][] = []
  async sideQuestion(text: string, sessionId: string | null) {
    this.sideQuestions.push([text, sessionId])
    return 'A side answer.'
  }
}

const MODELS: ModelOption[] = [
  { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)', description: '', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5', description: '', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { value: 'claude-haiku-4-5-20251001', resolvedModel: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5', description: '', efforts: [] },
]

let fake: FakeProvider
let chat: ReturnType<typeof useChat>

beforeEach(async () => {
  setActivePinia(createPinia())
  chat = useChat()
  fake = new FakeProvider()
  await chat.connect(fake)
})

describe('the working indicator', () => {
  const label = () => chat.activity?.label
  // These are the short labels of the plain setting; the step-by-step ones are tested below.
  beforeEach(() => prefs.progressDetail.set(false))

  test('follows a turn from step to step, and goes away when it ends', async () => {
    expect(chat.activity).toBeNull()
    await chat.send('go')
    expect(label()).toBe('Thinking…')
    fake.emit({ type: 'text', turnId: 'turn1', text: 'Let me look.' })
    expect(label()).toBe('Working…')
    fake.emit({ type: 'toolUse', turnId: 'turn1', toolUseId: 'u1', name: 'Bash', summary: 'ls' })
    expect(label()).toBe('Running a command…')
    fake.emit({ type: 'toolResult', turnId: 'turn1', toolUseId: 'u1', isError: false })
    expect(label()).toBe('Thinking…') // between steps
    fake.emit({ type: 'toolUse', turnId: 'turn1', toolUseId: 'u2', name: 'mcp__other__thing', summary: '' })
    expect(label()).toBe('Using mcp__other__thing…')
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'success', durationMs: 1 })
    expect(chat.activity).toBeNull()
  })

  test('says when Claude is only waiting on background work, and clears it when the turn ends', async () => {
    await chat.send('go')
    fake.emit({ type: 'text', turnId: 'turn1', text: 'Started an agent.' })
    fake.emit({ type: 'backgroundTasks', turnId: 'turn1', count: 1 })
    expect(label()).toBe('Waiting for a background task…')
    fake.emit({ type: 'backgroundTasks', turnId: 'turn1', count: 2 })
    expect(label()).toBe('Waiting for 2 background tasks…')
    fake.emit({ type: 'backgroundTasks', turnId: 'turn1', count: 0 })
    expect(label()).toBe('Working…')
    fake.emit({ type: 'backgroundTasks', turnId: 'turn1', count: 1 })
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'success', durationMs: 1 })
    await chat.send('next')
    expect(label()).toBe('Thinking…') // not left over from the turn before
  })

  test('says when it is waiting for the user', async () => {
    await chat.send('go')
    fake.emit({ type: 'toolUse', turnId: 'turn1', toolUseId: 'u1', name: 'Bash', summary: 'npm i' })
    fake.emit({ type: 'permissionRequest', turnId: 'turn1', requestId: 'p1', toolName: 'Bash', summary: 'npm i' })
    expect(chat.activity).toEqual({ label: 'Waiting for your answer', waiting: true })
    await chat.respondToPermission('p1', 'allow')
    expect(chat.activity).toEqual({ label: 'Running a command…', waiting: false })
  })

  // The same steps as one word, for `<html data-tk-activity>`.
  test('the kind of activity, for styles', async () => {
    expect(chat.activityKind).toBe('idle')
    await chat.send('go')
    expect(chat.activityKind).toBe('thinking')
    fake.emit({ type: 'text', turnId: 'turn1', text: 'Let me look.' })
    expect(chat.activityKind).toBe('replying')
    fake.emit({ type: 'toolUse', turnId: 'turn1', toolUseId: 'u1', name: 'Bash', summary: 'npm i' })
    expect(chat.activityKind).toBe('tool')
    fake.emit({ type: 'permissionRequest', turnId: 'turn1', requestId: 'p1', toolName: 'Bash', summary: 'npm i' })
    expect(chat.activityKind).toBe('waiting')
    await chat.respondToPermission('p1', 'allow')
    fake.emit({ type: 'toolResult', turnId: 'turn1', toolUseId: 'u1', isError: false })
    expect(chat.activityKind).toBe('thinking')
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'success', durationMs: 1 })
    expect(chat.activityKind).toBe('idle')
  })
})

describe('plugin authoring', () => {
  const tick = () => new Promise((r) => setTimeout(r, 0))

  test('messages carry the plugins folder once it is known', async () => {
    usePlugins().dir = '/home/me/.config/tinkr/plugins'
    await chat.send('make a plugin')
    expect(fake.sent[0].pluginsDir).toBe('/home/me/.config/tinkr/plugins')
  })

  test('a plugin request is done by the handler and answered, errors included', async () => {
    const asked: unknown[] = []
    chat.setPluginRequestHandler(async (ask) => {
      asked.push(ask)
      const name = 'name' in ask ? ask.name : undefined
      if (name === 'bad') throw new Error('exploded')
      return { text: `${ask.action} ${name}`, isError: false }
    })
    fake.emit({ type: 'pluginRequest', turnId: 't', requestId: 'g1', action: 'reload', name: 'notes' })
    fake.emit({ type: 'pluginRequest', turnId: 't', requestId: 'g2', action: 'status', name: 'bad' })
    fake.emit({ type: 'pluginRequest', turnId: 't', requestId: 'g3', action: 'inspect', part: 'chat' })
    await tick()
    // The handler gets what was asked, without the event's own fields.
    expect(asked[2]).toEqual({ action: 'inspect', part: 'chat' })
    expect(fake.pluginAnswers).toEqual([
      ['g1', { text: 'reload notes', isError: false }],
      ['g2', { text: "Tinkr couldn't do that: exploded", isError: true }],
      ['g3', { text: 'inspect undefined', isError: false }],
    ])
  })

  test('without a handler the agent still gets an answer', async () => {
    fake.emit({ type: 'pluginRequest', turnId: 't', requestId: 'g1', action: 'reload', name: 'notes' })
    await tick()
    expect(fake.pluginAnswers[0][1].isError).toBe(true)
  })

  test('a permission card knows it is about a setting', async () => {
    await chat.send('go')
    const appChange = { verb: 'turn on the plugin notes', once: true, note: 'Plugin code runs inside Tinkr.' }
    fake.emit({ type: 'permissionRequest', turnId: 'turn1', requestId: 'p1', toolName: 'mcp__tinkr__set_plugin_enabled', summary: 'notes: turn on', appChange })
    expect(chat.messages.at(-1)?.permission?.appChange).toEqual(appChange)
  })

  test('a permission card knows it is about a plugin', async () => {
    await chat.send('go')
    fake.emit({ type: 'permissionRequest', turnId: 'turn1', requestId: 'p1', toolName: 'Write', summary: 'notes/index.js', pluginEdit: { plugin: 'notes' } })
    expect(chat.messages.at(-1)?.permission?.pluginEdit).toEqual({ plugin: 'notes' })
  })
})

describe('chat store', () => {
  test('ready to send once the CLI is ok and signed in', () => {
    expect(chat.blocker).toBeNull()
    expect(chat.canSend).toBe(true)
  })

  test('streams a reply and remembers the session for the next message', async () => {
    await chat.send('hello')
    expect(chat.busy).toBe(true)
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 's1', model: 'm' })
    fake.emit({ type: 'text', turnId: 'turn1', text: 'Hi ' })
    fake.emit({ type: 'text', turnId: 'turn1', text: 'there' })
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'success', durationMs: 900, costUsd: 0.01 })
    expect(chat.busy).toBe(false)
    expect(chat.messages.map((m) => [m.role, m.text])).toEqual([
      ['user', 'hello'],
      ['assistant', 'Hi there'],
    ])
    await chat.send('again')
    expect(fake.sent[1].sessionId).toBe('s1')
  })

  // Claude Code's `costUsd` runs on across the chat; the line under a reply is that reply's.
  test('each reply shows its own cost, and the chat keeps the total', async () => {
    for (const [turnId, costUsd, turnCostUsd] of [['turn1', 5, 0.5], ['turn2', 5.25, 0.25]] as const) {
      await chat.send('hello')
      fake.emit({ type: 'turnStarted', turnId, sessionId: 's1', model: 'm' })
      fake.emit({ type: 'text', turnId, text: 'Hi' })
      fake.emit({ type: 'turnFinished', turnId, sessionId: 's1', outcome: 'success', durationMs: 900, costUsd, turnCostUsd })
    }
    expect(chat.messages.flatMap((m) => (m.done ? [m.done.costUsd] : []))).toEqual([0.5, 0.25])
    expect(chat.chatCostUsd).toBe(5.25)
  })

  test('only the text still arriving shows the typing cursor', async () => {
    await chat.send('hello')
    fake.emit({ type: 'text', turnId: 'turn1', text: 'Let me look.' })
    const first = chat.messages.at(-1)!.id
    expect(chat.streamingId).toBe(first)
    // A tool call: the text before it is finished, and nothing is streaming until more text comes.
    fake.emit({ type: 'toolUse', turnId: 'turn1', toolUseId: 'u1', name: 'Read', summary: 'a.ts' })
    expect(chat.streamingId).toBeNull()
    fake.emit({ type: 'text', turnId: 'turn1', text: 'Found it.' })
    expect(chat.streamingId).not.toBe(first)
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'success', durationMs: 1 })
    expect(chat.streamingId).toBeNull()

    // A reply cut off by a crash has no `done`, but no cursor either.
    await chat.send('again')
    fake.emit({ type: 'text', turnId: 'turn2', text: 'partial' })
    fake.emit({ type: 'disconnected', reason: 'crashed' })
    expect(chat.streamingId).toBeNull()

    // Nor do replies loaded from history.
    fake.emit({ type: 'connected' })
    fake.transcripts.set('old', [{ kind: 'user', text: 'q', attachments: [] }, { kind: 'assistant', text: 'a' }])
    await chat.openChat('old')
    expect(chat.streamingId).toBeNull()
  })

  test('a message sent while a turn runs waits in the queue instead of starting a second turn', async () => {
    await chat.send('one')
    expect(await chat.send('two')).toBe(true)
    expect(fake.sent).toHaveLength(1)
    expect(chat.queue.map((q) => q.text)).toEqual(['two'])
    expect(chat.messages.filter((m) => m.role === 'user').map((m) => m.text)).toEqual(['one']) // shown once it is sent
  })

  test('a turn that finishes before send() returns does not stay busy', async () => {
    const original = fake.send.bind(fake)
    fake.send = async (s, t) => {
      const id = await original(s, t)
      fake.emit({ type: 'turnFinished', turnId: id, sessionId: null, outcome: 'error', durationMs: 1, message: 'nope' })
      return id
    }
    await chat.send('x')
    expect(chat.busy).toBe(false)
    expect(chat.messages.at(-1)).toMatchObject({ role: 'error', text: 'nope' })
  })

  test('stop aborts the running turn', async () => {
    await chat.send('long')
    await chat.stop()
    expect(fake.aborted).toEqual(['turn1'])
  })

  test('new chat forgets the session', async () => {
    await chat.send('a')
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'success', durationMs: 1 })
    chat.newChat()
    expect(chat.messages).toHaveLength(0)
    expect(chat.sessionId).toBeNull()
  })

  test('turns run in the open project folder', async () => {
    await chat.setProject('/proj')
    await chat.send('hi')
    expect(fake.sent[0].cwd).toBe('/proj')
  })

  test('switching folders starts a fresh chat and leaves the running reply going in the background', async () => {
    await chat.setProject('/a')
    await chat.send('long')
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 's1', model: 'm' })
    await chat.setProject('/b')
    expect(fake.aborted).toEqual([]) // nothing was stopped
    expect(chat.messages).toHaveLength(0)
    expect(chat.sessionId).toBeNull()
    expect(chat.busy).toBe(false)
    expect(chat.liveStatus).toEqual({ s1: 'running' })
    expect(chat.liveChats.map((c) => [c.sessionId, c.folder])).toEqual([['s1', '/a']])
    // The old folder's turn keeps its own events, which don't leak into the new chat...
    fake.emit({ type: 'text', turnId: 'turn1', text: 'still going' })
    expect(chat.messages).toHaveLength(0)
    // ...and the chat is there when its folder is opened again.
    await chat.setProject('/a')
    expect(await chat.openChat('s1')).toBe(true)
    expect(chat.busy).toBe(true)
    expect(chat.messages.map((m) => m.text)).toEqual(['long', 'still going'])
  })

  test('chats without a folder keep running when a folder is opened', async () => {
    await chat.send('one')
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 's1', model: 'm' })
    chat.newChat()
    await chat.send('two')
    fake.emit({ type: 'turnStarted', turnId: 'turn2', sessionId: 's2', model: 'm' })
    await chat.setProject('/proj') // e.g. picking a chat that belongs to a folder
    expect(fake.aborted).toEqual([])
    expect(chat.liveStatus).toEqual({ s1: 'running', s2: 'running' })
    // A message sent here goes to the open folder; the others stay in no folder.
    await chat.send('three')
    expect(fake.sent.map((m) => m.cwd)).toEqual([undefined, undefined, '/proj'])
  })

  test("edits made in another folder wait until that folder is open, so review isn't confused", async () => {
    const seen: string[] = []
    chat.onFileEvent((e) => seen.push(`${e.type} ${e.path}`))
    await chat.setProject('/a')
    await chat.send('edit')
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 's1', model: 'm' })
    fake.emit({ type: 'fileWillChange', turnId: 'turn1', toolUseId: 'u1', path: '/a/x.ts', before: 'old' })
    expect(seen).toEqual(['fileWillChange /a/x.ts']) // its folder is open: shown at once
    await chat.setProject('/b')
    fake.emit({ type: 'fileChanged', turnId: 'turn1', toolUseId: 'u1', path: '/a/x.ts' })
    fake.emit({ type: 'fileWillChange', turnId: 'turn1', toolUseId: 'u2', path: '/a/y.ts', before: null })
    expect(seen).toHaveLength(1) // held
    await chat.setProject('/a')
    expect(seen).toEqual(['fileWillChange /a/x.ts', 'fileChanged /a/x.ts', 'fileWillChange /a/y.ts'])
    fake.emit({ type: 'fileChanged', turnId: 'turn1', toolUseId: 'u2', path: '/a/y.ts' })
    expect(seen).toHaveLength(4)
  })

  test("edits in the plugins folder are shown whichever folder is open", async () => {
    usePlugins().dir = '/home/.config/tinkr/plugins'
    const seen: string[] = []
    chat.onFileEvent((e) => seen.push(e.path))
    await chat.send('make a plugin') // a chat without a folder
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 's1', model: 'm' })
    await chat.setProject('/proj')
    fake.emit({ type: 'fileWillChange', turnId: 'turn1', toolUseId: 'u1', path: '/home/.config/tinkr/plugins/p/index.js', before: null })
    fake.emit({ type: 'fileWillChange', turnId: 'turn1', toolUseId: 'u2', path: '/home/notes.txt', before: null })
    expect(seen).toEqual(['/home/.config/tinkr/plugins/p/index.js'])
  })

  test('blocked when signed out or the agent stops', () => {
    fake.emit({ type: 'status', cli: { state: 'ok', path: '/c', version: '2.1.331' }, auth: { state: 'signedOut' }, models: [] })
    expect(chat.blocker).toMatch(/signed in/i)
    fake.emit({ type: 'disconnected', reason: 'crashed' })
    expect(chat.blocker).toMatch(/stopped/i)
    expect(chat.canSend).toBe(false)
  })
})

describe('toAgentEvent', () => {
  test('maps sidecar deltas to text events', () => {
    expect(toAgentEvent({ type: 'textDelta', turnId: 't', text: 'x' })).toEqual({ type: 'text', turnId: 't', text: 'x' })
  })
})

describe('tools, permissions and file events', () => {
  test('text after a tool call starts a new segment; the summary goes on the last one', async () => {
    await chat.send('fix it')
    fake.emit({ type: 'text', turnId: 'turn1', text: 'Looking.' })
    fake.emit({ type: 'toolUse', turnId: 'turn1', toolUseId: 'u1', name: 'Edit', summary: 'src/a.ts' })
    expect(chat.messages.at(-1)?.tool).toEqual({ id: 'u1', name: 'Edit', summary: 'src/a.ts', status: 'running' })
    fake.emit({ type: 'toolResult', turnId: 'turn1', toolUseId: 'u1', isError: false })
    fake.emit({ type: 'text', turnId: 'turn1', text: 'Done.' })
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'success', durationMs: 5 })
    expect(chat.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant'])
    expect(chat.messages[1].text).toBe('Looking.')
    expect(chat.messages[2].tool?.status).toBe('done')
    expect(chat.messages[3].text).toBe('Done.')
    expect(chat.messages[1].done).toBeUndefined()
    expect(chat.messages[3].done?.outcome).toBe('success')
  })

  test('a turn that ends on a tool call still gets a summary line', async () => {
    await chat.send('run it')
    fake.emit({ type: 'toolUse', turnId: 'turn1', toolUseId: 'u1', name: 'Bash', summary: 'ls' })
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'aborted', durationMs: 5 })
    expect(chat.messages.at(-1)?.role).toBe('assistant')
    expect(chat.messages.at(-1)?.done?.outcome).toBe('aborted')
    expect(chat.messages[1].tool?.status).toBe('done') // nothing left "running"
  })

  test('permission requests: answering records the choice and tells the provider', async () => {
    await chat.send('install it')
    fake.emit({ type: 'permissionRequest', turnId: 'turn1', requestId: 'p1', toolName: 'Bash', summary: 'npm i', detail: 'npm i' })
    expect(chat.pendingPermissions).toBe(1)
    await chat.respondToPermission('p1', 'allowForChat')
    expect(chat.messages.at(-1)?.permission?.state).toBe('allowedForChat')
    expect(fake.answers).toEqual([['p1', 'allowForChat']])
    expect(chat.pendingPermissions).toBe(0)
    await chat.respondToPermission('p1', 'deny') // already answered: ignored
    expect(fake.answers).toHaveLength(1)
  })

  test("Claude's questions wait for the user, and the answers are sent and kept", async () => {
    const questions = [{ question: 'Which one?', header: 'Pick', options: [{ label: 'A', description: '' }], multiSelect: false }]
    await chat.send('ask me')
    fake.emit({ type: 'permissionRequest', turnId: 'turn1', requestId: 'p1', toolName: 'AskUserQuestion', summary: '', questions })
    expect(chat.messages.at(-1)?.permission?.questions).toEqual(questions)
    expect(chat.activity?.waiting).toBe(true)
    await chat.respondToPermission('p1', 'allow', { 'Which one?': 'A' })
    expect(chat.messages.at(-1)?.permission).toMatchObject({ state: 'allowed', answers: { 'Which one?': 'A' } })
    expect(fake.questionAnswers).toEqual([{ 'Which one?': 'A' }])
  })

  test('stopping cancels a pending permission request', async () => {
    await chat.send('install it')
    fake.emit({ type: 'permissionRequest', turnId: 'turn1', requestId: 'p1', toolName: 'Bash', summary: 'npm i' })
    fake.emit({ type: 'permissionCancelled', requestId: 'p1' })
    expect(chat.messages.at(-1)?.permission?.state).toBe('cancelled')
  })

  test('file events go to listeners, not into the chat', async () => {
    const seen: FileEvent[] = []
    chat.onFileEvent((e) => seen.push(e))
    await chat.send('edit')
    fake.emit({ type: 'fileWillChange', turnId: 'turn1', toolUseId: 'u1', path: '/p/a.ts', before: 'x' })
    fake.emit({ type: 'fileChanged', turnId: 'turn1', toolUseId: 'u1', path: '/p/a.ts' })
    expect(seen.map((e) => e.type)).toEqual(['fileWillChange', 'fileChanged'])
    expect(chat.messages).toHaveLength(1) // just the user message
  })
})

describe('code references', () => {
  const ref = (over: Partial<CodeRef> = {}): CodeRef => ({
    path: '/p/src/a.ts', relPath: 'src/a.ts', fromLine: 3, toLine: 4, text: 'let x = 1\nlet y = 2', purpose: 'question', ...over,
  })

  test('a reference is sent as a selection block before the text, then cleared', async () => {
    chat.addRef(ref())
    expect(chat.focusRequests).toBe(1)
    await chat.send('what is this?')
    expect(fake.sent[0].text).toBe('<selection file="src/a.ts" lines="3-4" purpose="question">\nlet x = 1\nlet y = 2\n</selection>\n\nwhat is this?')
    expect(chat.messages[0].text).toBe('what is this?') // the chat shows the text and a chip, not the raw block
    expect(chat.messages[0].refs).toHaveLength(1)
    expect(chat.draftRefs).toEqual([])
  })

  test('a reference alone can be sent; adding the same lines again replaces the purpose', async () => {
    chat.addRef(ref())
    chat.addRef(ref({ purpose: 'change' }))
    expect(chat.draftRefs).toHaveLength(1)
    expect(chat.draftRefs[0].purpose).toBe('change')
    expect(await chat.send('  ')).toBe(true)
    expect(fake.sent[0].text.endsWith('Improve the selected code.')).toBe(true)
  })

  test('removing a reference', () => {
    chat.addRef(ref())
    chat.addRef(ref({ fromLine: 9, toLine: 9 }))
    chat.removeRef(0)
    expect(chat.draftRefs.map((r) => r.fromLine)).toEqual([9])
  })
})

describe('model and effort', () => {
  test('the default model and effort send nothing, so Claude Code picks', async () => {
    expect(chat.modelOption?.value).toBe('default')
    await chat.send('hi')
    expect(fake.sent[0].model).toBeUndefined()
    expect(fake.sent[0].effort).toBeUndefined()
  })

  test('a picked model and effort are sent', async () => {
    chat.setModel('opus')
    chat.setEffort('high')
    await chat.send('hi')
    expect(fake.sent[0]).toMatchObject({ model: 'opus', effort: 'high' })
  })

  test('new chats start with the default; a chat keeps its own', async () => {
    chat.setDefaultModel('opus')
    chat.setDefaultEffort('high')
    await chat.send('first')
    expect(fake.sent.at(-1)).toMatchObject({ model: 'opus', effort: 'high' })

    // Changing the default doesn't change a chat that has already started.
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 's1', model: 'opus' })
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'success', durationMs: 1 })
    chat.setDefaultModel('default')
    chat.setDefaultEffort(null)
    expect([chat.model, chat.effort]).toEqual(['opus', 'high'])

    // Nor does a pick in one chat change the default.
    chat.newChat()
    expect([chat.model, chat.effort]).toEqual(['default', null])
    chat.setModel('opus')
    expect(chat.defaultModel).toBe('default')
  })

  test('effort is dropped for a model without effort levels', async () => {
    chat.setEffort('max')
    chat.setModel('claude-haiku-4-5-20251001')
    expect(chat.effortLevels).toEqual([])
    expect(chat.effectiveEffort).toBeNull()
    await chat.send('hi')
    expect(fake.sent[0].effort).toBeUndefined()
  })

  test('a typed model id is sent as it is, and a rejected one shows the error', async () => {
    fake.emit({ type: 'status', cli: { state: 'ok', path: 'claude', version: '2.1.0' }, auth: { state: 'subscription', plan: 'pro' }, models: MODELS })
    chat.setModel('claude-opus-4-1')
    expect(chat.modelOption?.value).toBe('claude-opus-4-1')
    await chat.send('hello')
    expect(fake.sent.at(-1)?.model).toBe('claude-opus-4-1')
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'error', durationMs: 1, message: 'There is an issue with the selected model' })
    expect(chat.messages.at(-1)).toMatchObject({ role: 'error', text: 'There is an issue with the selected model' })
  })

  test('a model that is no longer offered falls back to the default', () => {
    chat.setModel('retired-model')
    expect(chat.modelOption?.value).toBe('default')
  })

  test("the turn's summary line records the model it ran on", async () => {
    await chat.send('hi')
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 's1', model: 'claude-opus-5-5' })
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'success', durationMs: 5 })
    expect(chat.messages.at(-1)?.done?.model).toBe('claude-opus-5-5')
  })
})

describe('modes', () => {
  const start = (turnId: string, sessionId: string, mode?: ChatMode) => fake.emit({ type: 'turnStarted', turnId, sessionId, model: 'm', mode })
  const finish = (turnId: string, sessionId: string) => fake.emit({ type: 'turnFinished', turnId, sessionId, outcome: 'success', durationMs: 1 })

  test('chats start in auto mode unless another default is set', async () => {
    expect(chat.mode).toBe('auto')
    useSettings().setAppValue(KEY_DEFAULT_MODE, 'plan')
    expect(chat.mode).toBe('plan')
    await chat.send('hi')
    expect(fake.sent[0].mode).toBe('plan')
    useSettings().setAppValue(KEY_DEFAULT_MODE, 'nonsense')
    chat.newChat()
    expect(chat.defaultMode).toBe('auto')
  })

  test('each chat keeps its own mode, whatever the default becomes', async () => {
    await chat.setMode('default')
    await chat.send('hi')
    start('turn1', 's1', 'default')
    finish('turn1', 's1')
    chat.newChat()
    expect(chat.mode).toBe('auto')
    await chat.send('another')
    start('turn2', 's2', 'auto')
    finish('turn2', 's2')
    useSettings().setAppValue(KEY_DEFAULT_MODE, 'plan')
    expect(chat.mode).toBe('auto')
    fake.transcripts.set('s1', [])
    await chat.openChat('s1')
    expect(chat.mode).toBe('default')
  })

  test('bypass stays on for a chat while the app is open, even when it is left and opened again', async () => {
    await chat.setMode('bypass')
    await chat.send('hi')
    start('turn1', 's1', 'bypass')
    finish('turn1', 's1')
    chat.newChat()
    expect(chat.mode).toBe('auto') // another chat: not in bypass
    fake.transcripts.set('s1', [])
    await chat.openChat('s1')
    expect(chat.mode).toBe('bypass')
    // Picking another mode ends it for good.
    await chat.setMode('default')
    chat.newChat()
    await chat.openChat('s1')
    expect(chat.mode).toBe('default')
  })

  test('switching during a turn tells the agent; the agent changing it moves the picker', async () => {
    await chat.send('hi')
    start('turn1', 's1', 'auto')
    await chat.setMode('plan')
    expect(fake.modeCalls).toEqual([['turn1', 'plan']])
    expect(chat.activity?.label).toBe('Planning…')
    fake.emit({ type: 'modeChanged', turnId: 'turn1', mode: 'default' })
    expect(chat.mode).toBe('default')
  })

  test('says when Claude Code used another mode than asked for', async () => {
    await chat.send('hi')
    start('turn1', 's1', 'default')
    expect(chat.messages.at(-1)).toMatchObject({ role: 'notice' })
    expect(chat.messages.at(-1)?.text).toContain("Auto mode isn't available")
    expect(chat.mode).toBe('auto') // the pick is kept
  })

  test('a model without auto mode is sent manual instead', async () => {
    fake.emit({
      type: 'status',
      cli: { state: 'ok', path: '/claude', version: '2.1.332' },
      auth: { state: 'subscription', plan: 'Claude Pro' },
      models: [{ value: 'default', displayName: 'Old', description: '', efforts: [], supportsAutoMode: false }],
    })
    expect(chat.autoAvailable).toBe(false)
    await chat.send('hi')
    expect(fake.sent[0].mode).toBe('default')
  })

  test('a plan is shown on its card and can be approved into auto mode', async () => {
    await chat.setMode('plan')
    await chat.send('plan it')
    start('turn1', 's1', 'plan')
    fake.emit({ type: 'permissionRequest', turnId: 'turn1', requestId: 'p1', toolName: 'ExitPlanMode', summary: '', plan: '# Plan' })
    expect(chat.messages.at(-1)?.permission?.plan).toBe('# Plan')
    await chat.respondToPermission('p1', 'allowAuto')
    expect(chat.messages.at(-1)?.permission?.state).toBe('allowed')
    expect(fake.answers).toEqual([['p1', 'allowAuto']])
    expect(fake.planNotes).toEqual([])
  })

  test('a plan can be sent back with a note, which never goes with an approval', async () => {
    await chat.setMode('plan')
    await chat.send('plan it')
    start('turn1', 's1', 'plan')
    const plan = (requestId: string) => fake.emit({ type: 'permissionRequest', turnId: 'turn1', requestId, toolName: 'ExitPlanMode', summary: '', plan: '# Plan' })
    plan('p1')
    await chat.respondToPermission('p1', 'deny', undefined, false, ' smaller steps ')
    expect(chat.messages.at(-1)?.permission).toMatchObject({ state: 'denied', revision: 'smaller steps' })
    plan('p2')
    await chat.respondToPermission('p2', 'allow', undefined, false, 'ignored')
    expect(fake.planNotes).toEqual(['smaller steps'])
    expect(chat.messages.at(-1)?.permission?.revision).toBeUndefined()
  })
})

describe('opening files Claude changes', () => {
  const plugins = '/home/me/.config/tinkr/plugins'
  test('always, except for plugin files, or never', () => {
    expect(opensOnChange(`${plugins}/notes/index.js`, plugins)).toBe(true)
    prefs.openOnChange.set('notPlugins')
    expect(opensOnChange(`${plugins}/notes/index.js`, plugins)).toBe(false)
    expect(opensOnChange('/proj/a.ts', plugins)).toBe(true)
    prefs.openOnChange.set('never')
    expect(opensOnChange('/proj/a.ts', plugins)).toBe(false)
  })
})

describe('attachments', () => {
  const file = (name: string, type: string, body: BlobPart) => new File([body], name, { type })

  test("a chat with another agent sends the files too", async () => {
    chat.setAgent('codex')
    await chat.addAttachments([file('shot.png', 'image/png', new Uint8Array([1, 2, 3]))])
    expect(await chat.send('what is this?')).toBe(true)
    expect(fake.sent[0].agent).toBe('codex')
    expect(fake.sent[0].attachments).toEqual([{ name: 'shot.png', mediaType: 'image/png', data: 'AQID' }])
  })

  test('files are read into the composer, sent as base64, and shown on the message', async () => {
    await chat.addAttachments([file('notes.md', '', '# Hi'), file('shot.png', 'image/png', new Uint8Array([1, 2, 3]))])
    expect(chat.draftAttachments.map((a) => [a.name, a.mediaType])).toEqual([
      ['notes.md', 'text/plain'],
      ['shot.png', 'image/png'],
    ])
    expect(await chat.send('')).toBe(true) // files alone can be sent
    expect(fake.sent[0].attachments).toEqual([
      { name: 'notes.md', mediaType: 'text/plain', data: btoa('# Hi') },
      { name: 'shot.png', mediaType: 'image/png', data: 'AQID' },
    ])
    // Only images keep their data on the message (for the thumbnail).
    expect(chat.messages[0].attachments).toEqual([
      { name: 'notes.md', mediaType: 'text/plain', data: undefined },
      { name: 'shot.png', mediaType: 'image/png', data: 'AQID' },
    ])
    expect(chat.draftAttachments).toEqual([])
  })

  test('any other file attaches as a file, to be saved for Claude; a huge one is refused', async () => {
    await chat.addAttachments([file('app.exe', 'application/octet-stream', new Uint8Array([0x4d, 0x5a, 0, 0])), file('a.txt', 'text/plain', 'ok')])
    expect(chat.draftAttachments.map((a) => [a.name, a.mediaType])).toEqual([
      ['app.exe', 'application/octet-stream'],
      ['a.txt', 'text/plain'],
    ])
    expect(chat.attachError).toBe('')
    const big = new Uint8Array(21 * 1024 * 1024)
    big[0] = 0xff
    await chat.addAttachments([file('big.bin', 'application/octet-stream', big)])
    expect(chat.attachError).toMatch(/big\.bin is 21\.0 MB/)
  })

  test('removing an attachment', async () => {
    await chat.addAttachments([file('a.txt', '', 'a'), file('b.txt', '', 'b')])
    chat.removeAttachment(chat.draftAttachments[0].id)
    expect(chat.draftAttachments.map((a) => a.name)).toEqual(['b.txt'])
  })

  test('a message takes only as many pictures and PDFs as Claude Code passes on; text is apart', async () => {
    const MB = 1024 * 1024
    // 10 MB of PDF is 13.3 MB of base64: one fits in Claude Code's 24 MB, two don't.
    await chat.addAttachments([file('a.pdf', 'application/pdf', new Uint8Array(10 * MB)), file('b.pdf', 'application/pdf', new Uint8Array(10 * MB)), file('notes.txt', '', 'x'.repeat(3 * MB))])
    expect(chat.draftAttachments.map((a) => a.name)).toEqual(['a.pdf', 'notes.txt'])
    expect(chat.attachError).toBe("b.pdf doesn't fit: Claude Code sends at most 18.0 MB of pictures and PDFs with a message.")
  })
})

describe('history', () => {
  const summary = (sessionId: string, title = sessionId, folder: string | null = null): ChatSummary => ({ sessionId, title, folder, lastModified: 1 })
  const settle = () => new Promise((r) => setTimeout(r, 0))

  test('the list loads on connect, per folder, and reloads after each turn', async () => {
    fake.chats.set(undefined, [summary('a')])
    fake.chats.set('/proj', [summary('p')])
    await fake.connect()
    await settle()
    expect(chat.chats.map((c) => c.sessionId)).toEqual(['a'])
    await chat.setProject('/proj')
    expect(chat.chats.map((c) => c.sessionId)).toEqual(['p'])

    fake.historyCalls = []
    await chat.send('hi')
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 'p2', outcome: 'success', durationMs: 1 })
    await settle()
    expect(fake.historyCalls).toEqual(['list /proj'])
  })

  test("a new chat is in the list as soon as it starts, before the history has it", async () => {
    await fake.connect()
    await settle()
    await chat.send('hello there')
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 's1', model: 'm' })
    await settle()
    expect(chat.chats).toEqual([]) // not saved far enough to be listed
    expect(chat.liveChats.map((c) => [c.sessionId, c.title])).toEqual([['s1', 'hello there']])
  })

  test('opening a chat shows its messages and continues it', async () => {
    await chat.setProject('/proj')
    fake.transcripts.set('s9', [
      { kind: 'user', text: '<selection file="src/a.ts" lines="2-3" purpose="change">\nx\n</selection>\n\nfix it', attachments: [] },
      { kind: 'tool', toolUseId: 't1', name: 'Edit', summary: 'src/a.ts', isError: false },
      { kind: 'tool', toolUseId: 't2', name: 'Bash', summary: 'npm test', isError: true },
      { kind: 'assistant', text: 'Done.' },
    ])
    expect(await chat.openChat('s9')).toBe(true)
    expect(fake.historyCalls.at(-1)).toBe('load s9 /proj')
    expect(chat.sessionId).toBe('s9')
    expect(chat.messages.map((m) => m.role)).toEqual(['user', 'tool', 'tool', 'assistant'])
    // The selection block comes back as a chip, with an absolute path to open.
    expect(chat.messages[0].text).toBe('fix it')
    expect(chat.messages[0].refs?.[0]).toMatchObject({ path: '/proj/src/a.ts', relPath: 'src/a.ts', fromLine: 2, toLine: 3, purpose: 'change' })
    expect(chat.messages[2].tool?.status).toBe('error')

    await chat.send('and again')
    expect(fake.sent[0].sessionId).toBe('s9')
  })

  test('a chat that fails to load leaves the current one alone', async () => {
    await chat.send('hello')
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'success', durationMs: 1 })
    expect(await chat.openChat('missing')).toBe(false)
    expect(chat.sessionId).toBe('s1')
    expect(chat.chatsError).toMatch(/no such chat/)
  })

  test('opening another chat while a reply is running leaves the first one running', async () => {
    fake.transcripts.set('s2', [{ kind: 'assistant', text: 'earlier' }])
    await chat.send('long')
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 's1', model: 'm' })
    expect(await chat.openChat('s2')).toBe(true)
    expect(chat.sessionId).toBe('s2')
    expect(chat.busy).toBe(false) // the chat on screen isn't the one that's running
    expect(chat.canSend).toBe(true)
    expect(chat.liveStatus).toEqual({ s1: 'running' })
    // The running chat still gets its events, and shows them when it comes back.
    fake.emit({ type: 'text', turnId: 'turn1', text: 'still working' })
    expect(chat.messages.map((m) => m.text)).toEqual(['earlier'])
    expect(await chat.openChat('s1')).toBe(true)
    expect(chat.busy).toBe(true)
    expect(chat.messages.map((m) => m.text)).toEqual(['long', 'still working'])
    expect(fake.historyCalls.filter((c) => c.startsWith('load s1'))).toEqual([]) // it wasn't reloaded
  })

  // Parallel chats: several can run at once, and the one on screen is only one of them.
  const started = (turnId: string, sessionId: string) => fake.emit({ type: 'turnStarted', turnId, sessionId, model: 'm' })

  test('a new chat can start while another is replying, and each gets only its own events', async () => {
    await chat.send('first')
    started('turn1', 's1')
    chat.newChat()
    expect(chat.messages).toEqual([])
    expect(chat.busy).toBe(false)
    await chat.send('second')
    started('turn2', 's2')
    fake.emit({ type: 'text', turnId: 'turn1', text: 'answer one' })
    fake.emit({ type: 'text', turnId: 'turn2', text: 'answer two' })
    expect(chat.messages.map((m) => m.text)).toEqual(['second', 'answer two'])
    expect(chat.liveStatus).toEqual({ s1: 'running', s2: 'running' })
    // Each one is continued in its own session.
    expect(fake.sent.map((m) => m.sessionId)).toEqual([null, null])

    fake.emit({ type: 'turnFinished', turnId: 'turn2', sessionId: 's2', outcome: 'success', durationMs: 1 })
    expect(chat.busy).toBe(false)
    expect(chat.liveStatus).toEqual({ s1: 'running' })
    await chat.openChat('s1')
    expect(chat.messages.map((m) => m.text)).toEqual(['first', 'answer one'])
    expect(chat.busy).toBe(true)
  })

  test('a chat that needs an answer while out of sight is flagged and can be answered when opened', async () => {
    await chat.send('first')
    started('turn1', 's1')
    chat.newChat()
    fake.emit({ type: 'permissionRequest', turnId: 'turn1', requestId: 'p1', toolName: 'Bash', summary: 'npm i' })
    expect(chat.liveStatus).toEqual({ s1: 'waiting' })
    expect(chat.messages).toEqual([]) // nothing leaks into the chat on screen
    expect(chat.pendingPermissions).toBe(0)
    const toasts = useNotifications().toasts
    expect(toasts.length).toBe(1)
    expect(toasts[0]!.text).toContain('first')
    expect(toasts[0]!.text).toContain('waiting for your answer')

    await chat.openChat('s1')
    expect(chat.pendingPermissions).toBe(1)
    await chat.respondToPermission('p1', 'allow')
    expect(fake.answers).toEqual([['p1', 'allow']])
  })

  test('plugins hear of a chat that needs the user or finishes, and whether it is the one on screen', async () => {
    const { api } = createApi({ name: 'p', manifest: { name: 'p' }, dir: null, builtIn: false })
    const heard: unknown[] = []
    api.app.onDidNeedAttention((r) => void heard.push(r))
    api.app.onDidFinishTurn((r) => void heard.push(r))
    await chat.send('first')
    started('turn1', 's1')
    fake.emit({ type: 'permissionRequest', turnId: 'turn1', requestId: 'p1', toolName: 'Bash', summary: 'npm i' })
    chat.newChat()
    fake.emit({ type: 'permissionRequest', turnId: 'turn1', requestId: 'p2', toolName: 'ExitPlanMode', summary: '', plan: 'secret plan' })
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'success', durationMs: 1 })
    expect(heard).toEqual([
      expect.objectContaining({ kind: 'permission', onScreen: true, turnId: 'turn1', sessionId: 's1', agent: 'claude' }),
      expect.objectContaining({ kind: 'plan', onScreen: false, turnId: 'turn1', sessionId: 's1' }),
      expect.objectContaining({ outcome: 'success', onScreen: false, turnId: 'turn1', sessionId: 's1' }),
    ])
  })

  test('a chat that answered but has background work left shows as finished, not running', async () => {
    await chat.send('first')
    started('turn1', 's1')
    chat.newChat()
    expect(chat.liveStatus).toEqual({ s1: 'running' })
    fake.emit({ type: 'replyFinished', turnId: 'turn1' })
    expect(chat.liveStatus).toEqual({ s1: 'unseen' })
    expect(useNotifications().toasts.at(-1)?.text).toContain('has finished')
    await chat.openChat('s1')
    expect(chat.liveStatus).toEqual({}) // seen; only background work is left
    fake.emit({ type: 'text', turnId: 'turn1', text: 'more' })
    expect(chat.liveStatus).toEqual({ s1: 'running' }) // it picked up again
  })

  test('a chat that finishes out of sight is marked until it is opened, then forgotten once idle', async () => {
    await chat.send('first')
    started('turn1', 's1')
    chat.newChat()
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'success', durationMs: 1 })
    expect(chat.liveStatus).toEqual({ s1: 'unseen' })
    expect(useNotifications().toasts.at(-1)?.text).toContain('has finished')
    await chat.openChat('s1')
    expect(chat.liveStatus).toEqual({})
    expect(chat.messages.at(-1)?.done?.outcome).toBe('success')
    chat.newChat() // idle now, so it is dropped rather than kept...
    fake.transcripts.set('s1', [{ kind: 'assistant', text: 'from history' }])
    await chat.openChat('s1') // ...and loaded from history when asked for again
    expect(chat.messages.map((m) => m.text)).toEqual(['from history'])
  })

  test('stopping a chat that is out of sight', async () => {
    await chat.send('first')
    started('turn1', 's1')
    chat.newChat()
    await chat.stopChat('s1')
    expect(fake.aborted).toEqual(['turn1'])
  })

  test('a running chat is stopped, and deleted once it has ended', async () => {
    fake.endOnAbort = true
    await chat.send('first')
    started('turn1', 's1')
    await chat.send('queued while it works')
    expect(await chat.deleteChat('s1')).toBe(true)
    expect(fake.aborted).toEqual(['turn1'])
    expect(fake.historyCalls.some((c) => c.startsWith('delete s1'))).toBe(true)
    expect(fake.sent).toHaveLength(1) // the queued message did not start a new turn
    expect(chat.sessionId).toBeNull() // the chat on screen was it, so a blank one is shown
  })

  test('a running chat out of sight is deleted too', async () => {
    fake.endOnAbort = true
    await chat.send('first')
    started('turn1', 's1')
    chat.newChat()
    expect(await chat.deleteChat('s1')).toBe(true)
    expect(fake.aborted).toEqual(['turn1'])
    expect(chat.liveStatus).toEqual({})
  })

  test("the agent's delete_chat names the chat, stops a running one and refuses its own", async () => {
    fake.endOnAbort = true
    fake.chats.set(undefined, [{ sessionId: 's1', title: 'Old work' } as ChatSummary])
    await chat.send('first')
    started('turn1', 's1')
    chat.newChat()
    await chat.send('second')
    started('turn2', 's2')
    const ask = async (action: 'checkDeleteChat' | 'deleteChat', chatId: string, nested?: boolean) => {
      fake.pluginAnswers.length = 0
      fake.emit({ type: 'pluginRequest', turnId: 'turn2', requestId: 'd', action, chatId, nested })
      await new Promise((r) => setTimeout(r, 0))
      return fake.pluginAnswers.at(-1)![1]
    }
    expect((await ask('checkDeleteChat', 's2')).isError).toBe(true) // the chat that is asking
    expect((await ask('checkDeleteChat', 'nope')).isError).toBe(true)
    const checked = await ask('checkDeleteChat', 's1')
    expect(checked).toMatchObject({ isError: false })
    expect(checked.text).toContain('Old work')
    expect(checked.text).toContain('running')
    expect(fake.aborted).toEqual([]) // asking changes nothing
    const done = await ask('deleteChat', 's1')
    expect(done).toMatchObject({ isError: false })
    expect(fake.aborted).toEqual(['turn1'])
    expect(fake.historyCalls.some((c) => c.startsWith('delete s1'))).toBe(true)
    expect(chat.sessionId).toBe('s2') // the one asking is untouched
  })

  test('background tasks and the working label belong to the chat on screen', async () => {
    await chat.send('first')
    started('turn1', 's1')
    chat.newChat()
    await chat.send('second')
    started('turn2', 's2')
    fake.emit({ type: 'backgroundTasks', turnId: 'turn1', count: 2 })
    expect(chat.activity?.label).not.toContain('background') // that is the other chat's
    fake.emit({ type: 'backgroundTasks', turnId: 'turn2', count: 1 })
    expect(chat.activity?.label).toBe('Waiting for a background task…')
  })

  test('all folders: one list for every folder; chats of other folders are renamed and deleted in their own', async () => {
    fake.chats.set(undefined, [summary('home1')])
    fake.chats.set('C:\\proj', [summary('p1', 'p1', 'C:\\proj')])
    chat.setAllFolders(true)
    await settle()
    expect(chat.chats.map((c) => c.sessionId)).toEqual(['home1', 'p1'])
    // Opening a folder keeps the same list (it already has every folder).
    await chat.setProject('c:/PROJ')
    expect(chat.chats.map((c) => c.sessionId)).toEqual(['home1', 'p1'])
    expect(chat.isHere('C:\\proj')).toBe(true) // same folder, different spelling
    expect(chat.isHere(null)).toBe(false)
    // A chat of another folder isn't opened here (the app switches folders first).
    fake.transcripts.set('home1', [])
    expect(await chat.openChat('home1')).toBe(false)
    await chat.renameChat('home1', 'Home chat')
    await chat.deleteChat('p1')
    expect(fake.historyCalls).toContain('rename home1 Home chat -')
    expect(fake.historyCalls).toContain('delete p1 C:\\proj')
  })

  test('switching folders twice at once does the work once', async () => {
    await chat.send('long')
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 's1', model: 'm' })
    await Promise.all([chat.setProject('/x'), chat.setProject('/x')])
    expect(chat.liveChats.map((c) => c.sessionId)).toEqual(['s1']) // parked once, not twice
    expect(fake.historyCalls.filter((c) => c === 'list /x')).toHaveLength(1)
  })

  test('rename and delete; deleting the open chat starts a new one', async () => {
    fake.chats.set(undefined, [summary('s1', 'old'), summary('s2')])
    fake.transcripts.set('s1', [{ kind: 'assistant', text: 'hi' }])
    await chat.openChat('s1')
    await chat.renameChat('s1', '  New name ')
    expect(fake.historyCalls).toContain('rename s1 New name -')
    expect(chat.chats[0].title).toBe('New name')
    await chat.deleteChat('s1')
    expect(chat.chats.map((c) => c.sessionId)).toEqual(['s2'])
    expect(chat.sessionId).toBeNull()
    expect(chat.messages).toEqual([])
  })
})

describe('parsePrompt', () => {
  test('round-trips formatPrompt, including escaped paths and the stock request', () => {
    const r: CodeRef = { path: '/p/a "b".ts', relPath: 'a "b".ts', fromLine: 1, toLine: 2, text: 'one\ntwo', purpose: 'question' }
    expect(parsePrompt(formatPrompt('why?', [r]), (rel) => `/p/${rel}`)).toEqual({ text: 'why?', refs: [r] })
    expect(parsePrompt(formatPrompt('', [r]))).toMatchObject({ text: '' })
    expect(parsePrompt('just text')).toEqual({ text: 'just text', refs: [] })
  })
})

describe('queued messages', () => {
  const finish = (turnId: string, outcome: 'success' | 'error' | 'aborted' = 'success') =>
    fake.emit({ type: 'turnFinished', turnId, sessionId: 's1', outcome, durationMs: 1 })
  const tick = () => new Promise((r) => setTimeout(r, 0))

  test('are sent one at a time, each when the turn before it ends', async () => {
    await chat.send('one')
    await chat.send('two')
    await chat.send('three')
    finish('turn1')
    await tick()
    expect(fake.sent.map((x) => x.text)).toEqual(['one', 'two'])
    expect(fake.sent[1].sessionId).toBe('s1') // it continues the conversation
    expect(chat.queue.map((q) => q.text)).toEqual(['three'])
    finish('turn2')
    await tick()
    expect(fake.sent.map((x) => x.text)).toEqual(['one', 'two', 'three'])
    expect(chat.queue).toEqual([])
  })

  test('wait after a stop, for the user to decide', async () => {
    await chat.send('one')
    await chat.send('two')
    finish('turn1', 'aborted')
    await tick()
    expect(fake.sent).toHaveLength(1)
    expect(chat.queue).toHaveLength(1)
    await chat.sendQueuedNow()
    expect(fake.sent.map((x) => x.text)).toEqual(['one', 'two'])
  })

  const start = (turnId: string) => fake.emit({ type: 'turnStarted', turnId, sessionId: 's1', model: 'opus' })
  const report = (n: number, state: 'taken' | 'withdrawn' | 'returned', turnId = 'turn1') =>
    fake.emit({ type: 'steered', turnId, messageId: fake.steered[n].messageId, state })
  const said = () => chat.messages.filter((m) => m.role === 'user' || m.role === 'assistant').map((m) => `${m.role}: ${m.text}`)

  test('are handed to the running turn, and join the chat when Claude reads them', async () => {
    await chat.send('one')
    start('turn1')
    fake.emit({ type: 'text', turnId: 'turn1', text: 'Working on it.' })
    await chat.send('two')
    expect(fake.steered.map((x) => x.text)).toEqual(['two'])
    expect(chat.queue[0].sent).toBeDefined()
    report(0, 'taken')
    expect(chat.queue).toEqual([])
    fake.emit({ type: 'text', turnId: 'turn1', text: 'Got that too.' })
    // The reply to it goes below it, not on the end of the text above.
    expect(said()).toEqual(['user: one', 'assistant: Working on it.', 'user: two', 'assistant: Got that too.'])
    finish('turn1')
    await tick()
    expect(fake.sent).toHaveLength(1)
  })

  test('written before the turn has started are handed over when it does', async () => {
    await chat.send('one')
    await chat.send('two')
    expect(fake.steered).toEqual([])
    start('turn1')
    expect(fake.steered.map((x) => x.text)).toEqual(['two'])
  })

  test('slash commands wait for the turn to end, and nothing jumps ahead of one', async () => {
    await chat.send('one')
    start('turn1')
    await chat.send('/compact')
    await chat.send('three')
    expect(fake.steered).toEqual([])
    finish('turn1')
    await tick()
    expect(fake.sent.map((x) => x.text)).toEqual(['one', '/compact'])
  })

  test('that never reached Claude are sent after the turn', async () => {
    await chat.send('one')
    start('turn1')
    await chat.send('two')
    report(0, 'returned')
    finish('turn1')
    await tick()
    expect(fake.sent.map((x) => x.text)).toEqual(['one', 'two'])
  })

  test('Send now interrupts the turn and sends that one first', async () => {
    await chat.send('one')
    start('turn1')
    await chat.send('two')
    await chat.send('three')
    await chat.sendQueuedNow(chat.queue[1].id)
    expect(fake.unsteered).toEqual([fake.steered[1].messageId]) // asked back before stopping
    expect(fake.aborted).toEqual([])
    report(1, 'withdrawn')
    await tick()
    expect(fake.aborted).toEqual(['turn1'])
    report(0, 'returned')
    finish('turn1', 'aborted')
    await tick()
    expect(fake.sent.map((x) => x.text)).toEqual(['one', 'three'])
    start('turn2')
    expect(fake.steered.at(-1)).toMatchObject({ turnId: 'turn2', text: 'two' })
  })

  test('Send now does not interrupt for a message Claude has just read', async () => {
    await chat.send('one')
    start('turn1')
    await chat.send('two')
    await chat.sendQueuedNow(chat.queue[0].id)
    report(0, 'taken')
    await tick()
    expect(fake.aborted).toEqual([])
    expect(said()).toEqual(['user: one', 'user: two'])
  })

  test('already handed over are taken back before being edited or removed', async () => {
    await chat.send('one')
    start('turn1')
    await chat.send('two')
    await chat.send('three')
    chat.unqueue(chat.queue[0].id)
    chat.dropQueued(chat.queue[1].id)
    expect(chat.queue).toHaveLength(2) // still there until the agent says so
    report(0, 'withdrawn')
    report(1, 'withdrawn')
    expect(chat.draft).toBe('two')
    expect(chat.queue).toEqual([])
  })

  test('a plain stop leaves them waiting', async () => {
    await chat.send('one')
    start('turn1')
    await chat.send('two')
    await chat.stop()
    report(0, 'returned')
    finish('turn1', 'aborted')
    await tick()
    expect(fake.sent).toHaveLength(1)
    expect(chat.queue.map((q) => q.sent)).toEqual([undefined])
  })

  test('can be taken back into the message box, or dropped', async () => {
    await chat.send('one')
    await chat.send('two')
    await chat.send('three')
    chat.unqueue(chat.queue[0].id)
    expect(chat.draft).toBe('two')
    chat.dropQueued(chat.queue[0].id)
    expect(chat.queue).toEqual([])
  })

  test('stay with their chat when you switch away', async () => {
    await chat.send('one')
    await chat.send('two')
    finish('turn1', 'error')
    chat.newChat()
    expect(chat.queue).toEqual([]) // this is the new chat's
    expect(await chat.openChat('s1')).toBe(true)
    expect(chat.queue.map((q) => q.text)).toEqual(['two'])
  })
})

describe('step-by-step progress', () => {
  test('names the file or command in progress', async () => {
    await chat.send('go')
    fake.emit({ type: 'toolUse', turnId: 'turn1', toolUseId: 'u1', name: 'Read', summary: 'src/main.ts' })
    expect(chat.activity?.label).toBe('Reading src/main.ts…')
    fake.emit({ type: 'toolResult', turnId: 'turn1', toolUseId: 'u1', isError: false })
    fake.emit({ type: 'toolUse', turnId: 'turn1', toolUseId: 'u2', name: 'Bash', summary: 'bun test' })
    expect(chat.activity?.label).toBe('Running bun test…')
  })

  test('shows the end of the thinking, until Claude acts or writes', async () => {
    await chat.send('go')
    fake.emit({ type: 'thinkingDelta', turnId: 'turn1', text: 'I should check the ' })
    fake.emit({ type: 'thinkingDelta', turnId: 'turn1', text: 'config loader first.' })
    expect(chat.activityDetail?.thinking).toBe('I should check the config loader first.')
    fake.emit({ type: 'toolUse', turnId: 'turn1', toolUseId: 'u1', name: 'Grep', summary: 'loadConfig' })
    expect(chat.activityDetail?.thinking).toBe('')
    expect(chat.activityDetail?.summary).toBe('Searched 1 time')
  })

  test('lists the sub-agents that are running, and what each is up to', async () => {
    await chat.send('go')
    fake.emit({
      type: 'task',
      turnId: 'turn1',
      task: { id: 'a1', toolUseId: 'u1', kind: 'local_agent', agentType: 'Explore', description: 'find the loader', status: 'running', background: false, startedAt: 1, lastTool: 'Grep' },
    })
    expect(chat.taskGroups[0].tasks.map((t) => [t.id, t.lastTool])).toEqual([['a1', 'Grep']])
    await chat.backgroundTool('u1')
    expect(fake.backgrounded).toEqual([['turn1', 'u1']])
  })

  test("a reopened chat's sub-agents are read from what was saved", async () => {
    await chat.send('go')
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 's1', model: 'claude' })
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'success', durationMs: 1 })
    fake.saved = [{ task: { id: 'a', toolUseId: 'a', kind: 'local_agent', description: 'd', status: 'completed', background: false, startedAt: 0 }, steps: [{ id: '1', kind: 'text', summary: 'hello' }] }]
    await chat.loadSavedTasks()
    expect(chat.stepsOf('a').map((s) => s.summary)).toEqual(['hello'])
  })

  test('is off when the setting is off', async () => {
    prefs.progressDetail.set(false)
    await chat.send('go')
    fake.emit({ type: 'thinkingDelta', turnId: 'turn1', text: 'hmm' })
    expect(chat.activityDetail).toBeNull()
  })
})

describe('tasks and sub-agents', () => {
  const task = (over: Record<string, unknown> = {}) =>
    ({ id: 'a1', toolUseId: 'u1', kind: 'local_agent', agentType: 'Explore', description: 'look around', status: 'running', background: true, startedAt: 1, ...over }) as never

  test('are kept per chat and updated in place', async () => {
    await chat.send('go')
    fake.emit({ type: 'task', turnId: 'turn1', task: task() })
    fake.emit({ type: 'task', turnId: 'turn1', task: task({ tokens: 900, toolUses: 2 }) })
    expect(chat.tasks).toHaveLength(1)
    expect(chat.tasks[0]).toMatchObject({ tokens: 900, toolUses: 2 })
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'success', durationMs: 1 })
    chat.newChat()
    expect(chat.tasks).toEqual([]) // another chat has its own
  })

  test("a sub-agent's steps arrive as they happen, and a result updates its step", async () => {
    await chat.send('go')
    fake.emit({ type: 'task', turnId: 'turn1', task: task() })
    fake.emit({ type: 'subagentStep', turnId: 'turn1', toolUseId: 'u1', step: { id: 't1', kind: 'tool', name: 'Grep', summary: 'loadConfig', status: 'running' } })
    fake.emit({ type: 'subagentStep', turnId: 'turn1', toolUseId: 'u1', step: { id: 't1', status: 'done' } })
    fake.emit({ type: 'subagentStep', turnId: 'turn1', toolUseId: 'u1', step: { id: 'x1', kind: 'text', summary: 'Found it in src/config.ts.' } })
    expect(JSON.parse(JSON.stringify(chat.stepsOf('u1')))).toMatchObject([
      { id: 't1', kind: 'tool', name: 'Grep', summary: 'loadConfig', status: 'done' },
      { id: 'x1', kind: 'text', summary: 'Found it in src/config.ts.' },
    ])
  })

  test('stopping one is asked of the running turn', async () => {
    await chat.send('go')
    await chat.stopTask('a1')
    expect(fake.stopped).toEqual([['turn1', 'a1']])
  })
})

describe('slash commands', () => {
  // Tinkr's own commands, registered the way the core plugin does.
  const api = { slashCommands: { register: (d: never) => useSlash().register('core', true, d) }, commands: { execute: async () => undefined } } as never
  const run = async (text: string) => {
    chat.draft = text
    return submitComposer()
  }
  const outputs = () => chat.messages.filter((m) => m.role === 'local')

  beforeEach(() => registerSlashCommands(api))

  test('run in the app and are never sent to Claude', async () => {
    expect(await run('/model opus')).toBe(true)
    expect(chat.model).toBe('opus')
    expect(fake.sent).toEqual([])
    expect(outputs().at(-1)?.text).toContain('Opus 5.5')
  })

  test('work while Claude is replying', async () => {
    await chat.send('go')
    await run('/effort high')
    expect(chat.effort).toBe('high')
    expect(chat.queue).toEqual([])
  })

  test('/clear starts a new chat', async () => {
    await chat.send('hello')
    await run('/clear')
    expect(chat.messages).toEqual([])
  })

  test('/btw asks a copy of the chat and shows the answer, without adding to it', async () => {
    await chat.send('hello')
    await run('/btw what is a monad?')
    expect(fake.sideQuestions).toEqual([['what is a monad?', null]])
    expect(outputs().at(-1)).toMatchObject({ command: '/btw what is a monad?', text: 'A side answer.', pending: false })
    expect(fake.sent).toHaveLength(1)
  })

  test('/usage shows the plan limits', async () => {
    await run('/usage')
    expect(outputs().at(-1)?.text).toContain('Current session (5 hours):** 12% used')
  })

  test("in another agent's chat, Claude-only commands say so and send nothing", async () => {
    chat.setAgent('codex')
    for (const command of ['/plan delete the tests', '/mode auto']) {
      await run(command)
      expect(outputs().at(-1)?.text).toContain('This chat uses Codex.')
    }
    await run('/usage')
    expect(outputs().at(-1)?.text).toContain('Week:** 40% used')
    expect(outputs().at(-1)?.text).not.toContain('Claude')
    await run('/status')
    expect(outputs().at(-1)?.text).toContain('**Agent:** Codex')
    expect(outputs().at(-1)?.text).not.toContain('Claude')
    expect(fake.sent).toEqual([])
  })

  test("the status dot names the chat's agent, not Claude's login", async () => {
    const { agent, auth, tone } = useAgentStatus()
    expect(auth.value).toBe('Claude Pro')
    chat.setAgent('codex')
    await new Promise((r) => setTimeout(r))
    expect([agent.value, auth.value, tone.value]).toEqual(['Codex', 'ChatGPT Plus', 'ok'])
    chat.setAgent('grok')
    expect([agent.value, tone.value]).toEqual(['Grok not found', 'bad'])
  })

  test("Claude Code's skills go to Claude as typed", async () => {
    useSlash().setClaudeCommands([{ name: 'review', description: 'Review', argumentHint: '', aliases: [] }])
    expect(await run('/review the diff')).toBe(true)
    expect(fake.sent.at(-1)?.text).toBe('/review the diff')
  })

  test('a name nobody has is reported and stays in the box', async () => {
    expect(await run('/nope')).toBe(false)
    expect(fake.sent).toEqual([])
    expect(outputs().at(-1)?.text).toContain('/nope')
  })

  test('a plugin can add one that sends a prompt, or one that runs code', async () => {
    useSlash().register('notes', false, { name: 'standup', description: 'Write my standup', prompt: (args) => `Write a standup. ${args}` })
    useSlash().register('notes', false, { name: 'shout', run: (args) => args.toUpperCase() })
    await run('/standup short')
    expect(fake.sent.at(-1)?.text).toBe('Write a standup. short')
    await run('/shout hi')
    expect(outputs().at(-1)?.text).toBe('HI')
  })

  test('a command that throws says so in the chat', async () => {
    useSlash().register('notes', false, {
      name: 'boom',
      run: () => {
        throw new Error('bad')
      },
    })
    await run('/boom')
    expect(outputs().at(-1)?.text).toContain('failed: bad')
  })

  test('names are checked, and none is taken twice', () => {
    const slash = useSlash()
    expect(() => slash.register('x', false, { name: 'a b', run: () => {} })).toThrow(/isn't a command name/)
    expect(() => slash.register('x', false, { name: 'model', run: () => {} })).toThrow(/already exists/)
    expect(() => slash.register('x', false, { name: 'both', run: () => {}, prompt: () => '' })).toThrow(/either run or prompt/)
  })

  test('the list holds commands, panels and skills, with the first source winning a name', () => {
    // (a real panel needs a page; the list only reads its id and title)
    usePlugins().panels.set('tasks', { id: 'tasks', title: 'Tasks' } as never)
    useSlash().setClaudeCommands([
      { name: 'model', description: 'duplicate', argumentHint: '', aliases: [] },
      { name: 'compact', description: 'Compact', argumentHint: '', aliases: [] },
    ])
    const by = (n: string) => useSlash().entries.find((e) => e.name === n)
    expect(by('model')?.source).toBe('tinkr')
    expect(by('tasks')?.source).toBe('panel')
    expect(by('compact')?.source).toBe('claude')
  })
})

describe('things Claude shows', () => {
  test('a picture or a page becomes a card in the chat, at its place in the turn', async () => {
    await chat.send('show me')
    fake.emit({ type: 'text', turnId: 'turn1', text: 'Here it is.' })
    fake.emit({ type: 'artifact', turnId: 'turn1', artifact: { id: 'a1', kind: 'image', title: 'The files panel', mediaType: 'image/png', data: 'AAAA', savedTo: 'docs/files.png' } })
    fake.emit({ type: 'artifact', turnId: 'turn1', artifact: { id: 'a2', kind: 'html', title: 'Mock', html: '<p>x</p>' } })
    const cards = chat.messages.filter((m) => m.role === 'artifact')
    expect(cards.map((m) => m.artifact?.title)).toEqual(['The files panel', 'Mock'])
    expect(chat.messages.indexOf(cards[0])).toBeGreaterThan(chat.messages.findIndex((m) => m.text === 'Here it is.'))
  })

  test('a reopened chat has its cards back, where the tool call was', async () => {
    fake.transcripts.set('with-cards', [
      { kind: 'user', text: 'show me', attachments: [] },
      { kind: 'tool', toolUseId: 't1', name: 'mcp__tinkr__screenshot', summary: 'window', isError: false },
      { kind: 'artifact', artifact: { id: 'a1', kind: 'image', title: 'Window', mediaType: 'image/png', data: 'AAAA' } },
      { kind: 'assistant', text: 'There.' },
    ])
    expect(await chat.openChat('with-cards')).toBe(true)
    expect(chat.messages.map((m) => m.role)).toEqual(['user', 'tool', 'artifact', 'assistant'])
    expect(chat.messages[2].artifact).toMatchObject({ id: 'a1', title: 'Window' })
  })

  test('a picture in an answer to a tool reaches the agent, so Claude can see it', async () => {
    chat.setPluginRequestHandler(async () => ({ text: 'Took a picture.', isError: false, image: { mediaType: 'image/png', data: 'AAAA' } }))
    await chat.send('go')
    fake.emit({ type: 'pluginRequest', turnId: 'turn1', requestId: 'r1', action: 'screenshot' })
    await new Promise((r) => setTimeout(r, 0))
    expect(fake.pluginAnswers).toEqual([['r1', { text: 'Took a picture.', isError: false, image: { mediaType: 'image/png', data: 'AAAA' } }]])
  })
})

describe('fork and rewind', () => {
  /** Two finished exchanges in chat s1. */
  async function talked() {
    setActivePinia(createPinia())
    const chat = useChat()
    const provider = new FakeProvider()
    await chat.connect(provider)
    for (const [i, text] of ['one', 'two'].entries()) {
      await chat.send(text)
      const turnId = `turn${i + 1}`
      provider.emit({ type: 'turnStarted', turnId, sessionId: 's1', model: 'm' })
      provider.emit({ type: 'turnFinished', turnId, sessionId: 's1', outcome: 'success', durationMs: 1 })
    }
    const second = chat.messages.filter((m) => m.role === 'user')[1]!
    return { chat, provider, second }
  }

  test('rewind drops the message and what followed, and resumes there next time', async () => {
    const { chat, provider, second } = await talked()
    provider.branch = { sessionId: 's1', resumeAt: 'entry-1' }
    await chat.branchAt(second.id, 'rewind')
    expect(provider.branches).toEqual([['s1', provider.sent[1]!.messageId!, 'rewind']])
    expect(chat.messages.filter((m) => m.role === 'user').map((m) => m.text)).toEqual(['one'])
    expect(chat.draft).toBe('two')
    await chat.send('again')
    expect(provider.sent[2]).toMatchObject({ sessionId: 's1', resumeAt: 'entry-1' })
    provider.emit({ type: 'turnStarted', turnId: 'turn3', sessionId: 's1', model: 'm' })
    provider.emit({ type: 'turnFinished', turnId: 'turn3', sessionId: 's1', outcome: 'success', durationMs: 1 })
    await chat.send('more')
    expect(provider.sent[3]!.resumeAt).toBeUndefined()
  })

  test('fork opens the copy with the message in the box', async () => {
    const { chat, provider, second } = await talked()
    provider.branch = { sessionId: 's2' }
    provider.transcripts.set('s2', [{ kind: 'user', text: 'one', attachments: [], messageId: 'u1' }])
    await chat.branchAt(second.id, 'fork')
    expect(chat.sessionId).toBe('s2')
    expect(chat.messages.map((m) => m.messageId)).toEqual(['u1'])
    expect(chat.draft).toBe('two')
  })

  test('going back to the first message starts a new chat', async () => {
    const { chat } = await talked()
    await chat.branchAt(chat.messages[0]!.id, 'rewind')
    expect(chat.sessionId).toBeNull()
    expect(chat.messages).toEqual([])
    expect(chat.draft).toBe('one')
  })
})

describe('which chat is which, for plugins', () => {
  const plugin = () => createApi({ name: 'p', manifest: { name: 'p', permissions: ['agent'] }, dir: null, builtIn: false }).api

  test("a reopened chat's pictures are fetched after it is shown, newest first", async () => {
    const card = (id: string) => ({ kind: 'artifact' as const, artifact: { id, kind: 'image' as const, title: id, mediaType: 'image/png', data: '', later: { width: 4, height: 3 } } })
    fake.transcripts.set('pics', [card('first'), card('second'), card('gone')])
    fake.cards.set('first', 'AAAA')
    fake.cards.set('second', 'BBBB')
    const chat = useChat()
    expect(await chat.openChat('pics')).toBe(true)
    await Bun.sleep(0)
    expect(fake.historyCalls.filter((c) => c.startsWith('card '))).toEqual(['card pics gone', 'card pics second', 'card pics first'])
    expect(chat.messages.map((m) => m.artifact)).toMatchObject([{ data: 'AAAA' }, { data: 'BBBB' }, { data: '', later: { failed: true } }])
    expect(chat.messages[0]!.artifact).toHaveProperty('later', undefined)
  })

  test('a new chat has an id before it has a session, and keeps it when reopened', async () => {
    const api = plugin()
    chat.setAgent('codex')
    const before = api.app.chat()
    expect(before).toMatchObject({ agent: 'codex', sessionId: null, mode: 'default' })
    expect(before.capabilities).toMatchObject({ attachments: true, steering: true, branching: false, pluginTools: true, reusableApprovals: true, modes: ['default', 'auto', 'bypass'] })
    await chat.send('go')
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 'x1', model: 'gpt' })
    expect(api.app.chat()).toMatchObject({ id: before.id, sessionId: 'x1' })
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 'x1', outcome: 'success', durationMs: 1 })
    chat.newChat()
    expect(api.app.chat().id).not.toBe(before.id)
    fake.transcripts.set('x1', [])
    fake.agentOfChat.set('x1', 'codex')
    await chat.openChat('x1')
    expect(api.app.chat().id).toBe(before.id)
  })

  test('switching chats is told, and replies say which chat they are from', async () => {
    const api = plugin()
    const chats: string[] = []
    const replies: unknown[] = []
    api.app.onDidChangeChat((c) => void chats.push(c.agent))
    api.agent.onDidReceive((e) => void replies.push(e))
    await chat.send('go')
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 's1', model: 'm' })
    await nextTick()
    const first = api.app.chat().id
    chat.newChat()
    chat.setAgent('codex')
    await nextTick()
    fake.emit({ type: 'text', turnId: 'turn1', text: 'behind' })
    expect(chats.at(-1)).toBe('codex')
    expect(replies).toEqual([{ type: 'text', text: 'behind', turnId: 'turn1', chatId: first, agent: 'claude', sessionId: 's1' }])
  })

  test('what a chat was allowed is shown for that chat only, and can be taken back', async () => {
    chat.setAgent('codex')
    await chat.send('go')
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 'x1', model: 'gpt' })
    fake.emit({ type: 'grants', sessionId: 'x1', grants: [{ id: 'g1', label: 'Run bun test in /p' }] })
    expect(chat.grants).toHaveLength(1)
    await chat.revokeGrant('g1')
    expect(fake.revoked).toEqual([['x1', 'g1']])
    chat.newChat()
    expect(chat.grants).toEqual([])
  })
})

describe('bypass permissions', () => {
  test('is offered for any agent, and is never saved', async () => {
    chat.setAgent('codex')
    expect(chat.currentChat().capabilities.modes).toEqual(['default', 'auto', 'bypass'])
    await chat.setMode('bypass')
    expect(chat.mode).toBe('bypass')
    await chat.send('go')
    expect(fake.sent[0]).toMatchObject({ agent: 'codex', mode: 'bypass' })
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 'x1', model: 'gpt', mode: 'bypass' })
    expect(chat.mode).toBe('bypass')
    expect(JSON.stringify(useSettings().data)).not.toContain('"x1":"bypass"')
  })

  test('a new chat doesn’t start in it, and it can be left', async () => {
    useSettings().setAppValue(KEY_DEFAULT_MODE, 'bypass')
    expect(chat.defaultMode).toBe('auto')
    expect(chat.mode).not.toBe('bypass')
    await chat.setMode('bypass')
    await chat.setMode('default')
    expect(chat.mode).toBe('default')
  })
})

describe('auto for the other agents', () => {
  test('they start in manual, and keep Auto once it is picked', async () => {
    chat.setAgent('codex')
    expect(chat.defaultMode).toBe('auto') // Claude's default
    expect(chat.mode).toBe('default')
    await chat.setMode('auto')
    await chat.send('go')
    expect(fake.sent[0]).toMatchObject({ agent: 'codex', mode: 'auto' })
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 'x1', model: 'gpt', mode: 'auto' })
    expect(chat.mode).toBe('auto')
    await chat.setMode('default')
    expect(chat.mode).toBe('default')
  })
})

describe('choosing an agent', () => {
  const finish = (turnId: string, sessionId: string) => {
    fake.emit({ type: 'turnStarted', turnId, sessionId, model: 'gpt' })
    fake.emit({ type: 'turnFinished', turnId, sessionId, outcome: 'success', durationMs: 1 })
  }

  test('another agent is sent only the folder, and the chat keeps it', async () => {
    chat.setAgent('codex')
    await chat.setMode('plan') // only Claude's chats have it
    expect(chat.mode).toBe('default')
    await chat.send('go')
    expect(fake.sent[0]).toEqual({ sessionId: null, text: 'go', turnId: 'turn1', agent: 'codex', cwd: undefined, model: undefined, effort: undefined, localServer: undefined, blocks: [], chatProject: undefined, chatProjects: [], pluginsDir: undefined, mode: 'default', shared: { memory: true, chatSearch: true, autoSave: true } })
    finish('turn1', 'x1')
    chat.setAgent('claude') // too late
    chat.setDefaultAgent('grok')
    expect(chat.agentId).toBe('codex')
    expect(chat.messages[0]!.messageId).toBeUndefined() // nothing to fork or rewind at
    await chat.send('more')
    expect(fake.sent[1]).toMatchObject({ sessionId: 'x1', agent: 'codex' })
  })

  test("a message written while another agent works is handed to its turn, and goes after the reply", async () => {
    chat.setAgent('codex')
    await chat.send('go')
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 'x1', model: 'gpt' })
    await chat.send('and this')
    // The agent holds it until its reply ends (no way into a reply that is still going).
    expect(fake.steered.map((x) => x.text)).toEqual(['and this'])
    expect(fake.sent).toHaveLength(1)
    fake.emit({ type: 'steered', turnId: 'turn1', messageId: fake.steered[0].messageId, state: 'taken' })
    expect(chat.queue).toHaveLength(0)
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 'x1', outcome: 'success', durationMs: 1 })
    await Bun.sleep(0)
    // Taken: nothing is sent again as a turn of its own.
    expect(fake.sent).toHaveLength(1)
  })

  test('a message another agent hands back is sent as a turn of its own', async () => {
    chat.setAgent('codex')
    await chat.send('go')
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 'x1', model: 'gpt' })
    await chat.send('and this')
    fake.emit({ type: 'steered', turnId: 'turn1', messageId: fake.steered[0].messageId, state: 'returned' })
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 'x1', outcome: 'success', durationMs: 1 })
    await Bun.sleep(0)
    expect(fake.sent[1]).toMatchObject({ text: 'and this', agent: 'codex' })
  })

  test("another agent has its own models, not Claude's defaults", async () => {
    chat.setDefaultModel('opus')
    chat.setDefaultEffort('max')
    chat.setAgent('codex')
    await Bun.sleep(0)
    expect(chat.chatModels.map((m) => m.value)).toEqual(['default', 'gpt-x'])
    chat.setModel('gpt-x')
    chat.setEffort('high')
    await chat.send('go')
    expect(fake.sent[0]).toMatchObject({ agent: 'codex', model: 'gpt-x', effort: 'high' })
    finish('turn1', 'x1')
    expect(chat.model).toBe('gpt-x')
    expect(chat.models.map((m) => m.value)).toContain('opus') // still Claude's
  })

  test("another agent's listed commands are offered and sent as typed", async () => {
    chat.setAgent('codex')
    expect(useSlash().entries.find((e) => e.name === 'compact')?.source).toBe('agent')
    expect(useSlash().resolve('logout')).toBeNull()
  })

  test('logging an agent out reads its account again', async () => {
    const accounts = useAgentAccounts()
    await accounts.load('codex')
    expect(accounts.states.codex?.account?.loggedIn).toBe(true)
    await accounts.logOut('codex')
    expect(fake.loggedOut).toEqual(['codex'])
    expect(accounts.states.codex?.account?.loggedIn).toBe(false)
  })

  test("Claude Code's slash commands aren't offered to another agent", () => {
    const slash = useSlash()
    slash.setClaudeCommands([{ name: 'my-skill', description: '', argumentHint: '', aliases: [] }])
    expect(slash.resolve('my-skill')?.kind).toBe('claude')
    chat.setAgent('codex')
    expect(slash.resolve('my-skill')).toBeNull()
    expect(slash.entries.some((e) => e.name === 'my-skill')).toBe(false)
  })

  test('a saved chat comes back with its agent', async () => {
    fake.transcripts.set('x9', [{ kind: 'user', text: 'q', attachments: [] }])
    fake.agentOfChat.set('x9', 'codex')
    expect(await chat.openChat('x9')).toBe(true)
    expect(chat.agentId).toBe('codex')
    await chat.send('more')
    expect(fake.sent[0]).toMatchObject({ sessionId: 'x9', agent: 'codex' })
  })

  test('new chats start with the default, and a missing agent blocks sending', async () => {
    chat.setDefaultAgent('grok')
    chat.newChat()
    expect(chat.agentId).toBe('grok')
    expect(chat.blocker).toContain("Grok isn't installed")
    expect(await chat.send('go')).toBe(false)
  })
})

describe('a command the agent runs (run_command)', () => {
  let chat: ReturnType<typeof useChat>
  let fake: FakeProvider
  beforeEach(async () => {
    setActivePinia(createPinia())
    chat = useChat()
    fake = new FakeProvider()
    fake.commands = [{ name: 'compact', description: '', argumentHint: '', aliases: [] }, { name: 'login', description: '', argumentHint: '', aliases: [] }]
    await chat.connect(fake)
    registerSlashCommands({ slashCommands: { register: (d: never) => useSlash().register('core', true, d) }, commands: { execute: async () => undefined } } as never)
    useSlash().setClaudeCommands(fake.commands)
    await chat.send('please')
  })
  const settle = () => new Promise((r) => setTimeout(r, 0))
  const ask = async (command: string, action: 'checkCommand' | 'runCommand' = 'runCommand') => {
    fake.emit({ type: 'pluginRequest', turnId: 'turn1', requestId: 'r', action, command })
    await settle()
    return fake.pluginAnswers.at(-1)![1]
  }
  const finish = async (outcome: 'success' | 'aborted' = 'success') => {
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome, durationMs: 1 })
    await settle()
  }

  test('waits for the reply to end, and leaves the message box alone', async () => {
    chat.draft = 'half written'
    expect((await ask('/compact keep the tests')).isError).toBe(false)
    expect(fake.sent).toHaveLength(1)
    await finish()
    expect(fake.sent.at(-1)).toMatchObject({ text: '/compact keep the tests', sessionId: 's1' })
    expect(chat.draft).toBe('half written')
  })

  test("runs Tinkr's own commands in the app", async () => {
    await ask('/model opus')
    await finish()
    expect(chat.model).toBe('opus')
    expect(fake.sent).toHaveLength(1)
  })

  test('is dropped when the reply is stopped', async () => {
    await ask('/compact')
    await finish('aborted')
    expect(fake.sent).toHaveLength(1)
  })

  test("refuses what is the user's only, what doesn't exist, and a second one", async () => {
    for (const command of ['/mode auto', '/login', '/nothing', 'hello']) expect((await ask(command, 'checkCommand')).isError).toBe(true)
    expect((await ask('/mode plan', 'checkCommand')).isError).toBe(false)
    await ask('/compact')
    expect((await ask('/compact')).isError).toBe(true)
  })
})

describe('started chats: helpers and separate ones', () => {
  let chat: ReturnType<typeof useChat>
  let fake: FakeProvider
  beforeEach(async () => {
    setActivePinia(createPinia())
    chat = useChat()
    fake = new FakeProvider()
    await chat.connect(fake)
    await chat.send('please')
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 'parent', model: 'claude' })
  })
  const settle = () => new Promise((r) => setTimeout(r, 0))
  const typo = { title: 'Typo check', prompt: 'check' }
  const start = async (kind: 'helper' | 'separate') => {
    const helper = kind === 'helper'
    fake.emit({ type: 'pluginRequest', turnId: 'turn1', requestId: 'r', action: 'startChat', chats: [typo], nest: helper, report: helper })
    await settle()
  }
  const finish = async (turnId: string, sessionId: string, outcome: 'success' | 'aborted' = 'success') => {
    fake.emit({ type: 'turnFinished', turnId, sessionId, outcome, durationMs: 1 })
    await settle()
  }
  const run = async () => {
    fake.emit({ type: 'turnStarted', turnId: 'turn2', sessionId: 'child', model: 'claude' })
    fake.emit({ type: 'text', turnId: 'turn2', text: 'One typo.' })
  }

  test("a helper is listed under its chat and its reply comes back", async () => {
    await start('helper')
    await run()
    expect(chatLinks.get()).toEqual({ child: 'parent' })
    await finish('turn1', 'parent')
    await finish('turn2', 'child')
    expect(fake.sent.at(-1)).toMatchObject({ sessionId: 'parent' })
    expect(parseHelperReplies(fake.sent.at(-1)!.text)).toEqual([{ title: 'Typo check', text: 'One typo.' }])
  })

  test('a separate chat is listed beside and sends nothing back', async () => {
    await start('separate')
    await run()
    await finish('turn1', 'parent')
    await finish('turn2', 'child')
    expect(chatLinks.get()).toEqual({})
    expect(fake.sent).toHaveLength(2)
  })

  const planned = async (turnId = 'turn1') => {
    fake.emit({ type: 'pluginRequest', turnId, requestId: 'r', action: 'startChat', chats: [typo], report: true, then: ['Fix typos'] })
    await settle()
  }
  const card = () => chat.messages.find((m) => m.role === 'spawn')!.spawn!
  const check = async (turnId: string, title: string) => {
    fake.pluginAnswers.length = 0
    fake.emit({ type: 'pluginRequest', turnId, requestId: 'c', action: 'checkStartChat', titles: [title] })
    await settle()
    return (fake.pluginAnswers.at(-1)![1] as { start?: string }).start
  }
  /** The helper reports back, which starts the parent's next turn ("turn3"). */
  const reportBack = async () => {
    await run()
    await finish('turn1', 'parent')
    await finish('turn2', 'child')
    fake.emit({ type: 'turnStarted', turnId: 'turn3', sessionId: 'parent', model: 'claude' })
  }

  test('an approved follow-up needs no card, once; anything else after a reply does', async () => {
    await planned()
    expect(card().then).toEqual([{ title: 'Fix typos', state: 'waiting' }])
    await reportBack()
    expect(await check('turn3', 'Rewrite everything')).toBe('afterReply')
    expect(await check('turn3', 'fix typos')).toBe('planned')
    expect(await check('turn3', 'Fix typos')).toBe('afterReply')
  })

  test('a turn started by a reply cannot line up more', async () => {
    await start('helper')
    await reportBack()
    await planned('turn3')
    expect(chat.messages.filter((m) => m.role === 'spawn').at(-1)!.spawn!.then).toBeUndefined()
  })

  test('a follow-up is dropped when the reply passes without starting it', async () => {
    await planned()
    await reportBack()
    await finish('turn3', 'parent')
    expect(card().then![0].state).toBe('dropped')
  })

  test('stopping the helper drops what was to follow it', async () => {
    await planned()
    await run()
    await finish('turn1', 'parent')
    await finish('turn2', 'child', 'aborted')
    expect(card().then![0].state).toBe('dropped')
  })

  /** Two chats asked for at once, running as turn2 ("a") and turn3 ("b"). */
  const startTwo = async (over: Record<string, unknown> = {}) => {
    fake.emit({ type: 'pluginRequest', turnId: 'turn1', requestId: 'r', action: 'startChat', chats: [typo, { title: 'Links', prompt: 'links' }], report: true, ...over })
    await settle()
    for (const [turnId, sessionId] of [['turn2', 'a'], ['turn3', 'b']]) {
      fake.emit({ type: 'turnStarted', turnId, sessionId, model: 'claude' })
      fake.emit({ type: 'text', turnId, text: `from ${sessionId}` })
    }
    await finish('turn1', 'parent')
  }

  test('replies from chats started together come back as one message', async () => {
    await startTwo()
    await finish('turn3', 'b')
    expect(fake.sent).toHaveLength(3)
    await finish('turn2', 'a')
    expect(fake.sent).toHaveLength(4)
    expect(parseHelperReplies(fake.sent.at(-1)!.text)).toEqual([
      { title: 'Links', text: 'from b' },
      { title: 'Typo check', text: 'from a' },
    ])
  })

  test('one the user stopped is said so; stopping them all sends nothing', async () => {
    await startTwo()
    await finish('turn2', 'a', 'aborted')
    await finish('turn3', 'b')
    expect(parseHelperReplies(fake.sent.at(-1)!.text)[0].text).toStartWith('The user stopped it')
    const sent = fake.sent.length
    await startTwo()
    await finish('turn2', 'a', 'aborted')
    await finish('turn3', 'b', 'aborted')
    expect(fake.sent).toHaveLength(sent + 2)
  })

  /** The parent (still in "turn1") asks to message a chat; the answer it gets back. */
  const message = async (chatId: string, text = 'now do B', report?: boolean) => {
    fake.pluginAnswers.length = 0
    fake.emit({ type: 'pluginRequest', turnId: 'turn1', requestId: 'm', action: 'messageChat', chatId, message: text, ...(report === undefined ? {} : { report }) })
    await settle()
    return fake.pluginAnswers.at(-1)![1] as { text: string; isError: boolean }
  }

  test('a message to a chat that is idle starts a turn for it, and its reply comes back', async () => {
    await start('separate')
    await run()
    await finish('turn2', 'child')
    const sentBefore = fake.sent.length
    const answer = await message('child')
    expect(answer.isError).toBe(false)
    expect(answer.text).toContain('idle')
    expect(fake.sent).toHaveLength(sentBefore + 1)
    expect(fake.sent.at(-1)).toMatchObject({ sessionId: 'child' })
    // It tells the chat who wrote it, and the chat list shows it as a message from the parent.
    expect(parseHelperReplies(fake.sent.at(-1)!.text)).toEqual([{ title: 'please', text: 'now do B', message: true }])
    fake.emit({ type: 'turnStarted', turnId: 'turn3', sessionId: 'child', model: 'claude' })
    fake.emit({ type: 'text', turnId: 'turn3', text: 'B done.' })
    await finish('turn1', 'parent')
    await finish('turn3', 'child')
    expect(fake.sent.at(-1)).toMatchObject({ sessionId: 'parent' })
    expect(parseHelperReplies(fake.sent.at(-1)!.text)).toEqual([{ title: 'Typo check', text: 'B done.' }])
  })

  test('a message to a chat that is still working is handed to its running turn', async () => {
    await start('separate')
    await run()
    const answer = await message('child')
    expect(answer.isError).toBe(false)
    expect(answer.text).toContain('running turn')
    expect(fake.steered).toHaveLength(1)
    expect(fake.steered[0].turnId).toBe('turn2')
    expect(parseHelperReplies(fake.steered[0].text)[0]).toMatchObject({ text: 'now do B', message: true })
    // Claude reads it, answers, and the answer to both goes back to the parent.
    fake.emit({ type: 'steered', turnId: 'turn2', messageId: fake.steered[0].messageId, state: 'taken' })
    fake.emit({ type: 'text', turnId: 'turn2', text: 'Both done.' })
    await finish('turn1', 'parent')
    await finish('turn2', 'child')
    expect(fake.sent.at(-1)).toMatchObject({ sessionId: 'parent' })
    expect(parseHelperReplies(fake.sent.at(-1)!.text)[0].text).toContain('Both done.')
  })

  test('with report false nothing comes back', async () => {
    await start('separate')
    await run()
    await finish('turn2', 'child')
    await message('child', 'fyi', false)
    fake.emit({ type: 'turnStarted', turnId: 'turn3', sessionId: 'child', model: 'claude' })
    fake.emit({ type: 'text', turnId: 'turn3', text: 'ok' })
    await finish('turn1', 'parent')
    const sent = fake.sent.length
    await finish('turn3', 'child')
    expect(fake.sent).toHaveLength(sent)
  })

  test('only a chat this one started can be messaged, and not itself', async () => {
    await start('separate')
    await run()
    expect((await message('nope')).isError).toBe(true)
    const self = await message('parent')
    expect(self.isError).toBe(true)
    expect(self.text).toContain('this chat')
    expect(fake.steered).toHaveLength(0)
    expect(fake.sent).toHaveLength(2) // the parent's first message, the helper's prompt
  })

  test('the check names the chat, and says when it is working', async () => {
    await start('separate')
    await run()
    fake.pluginAnswers.length = 0
    fake.emit({ type: 'pluginRequest', turnId: 'turn1', requestId: 'c', action: 'checkMessageChat', chatId: 'child' })
    await settle()
    const checked = fake.pluginAnswers.at(-1)![1]
    expect(checked.isError).toBe(false)
    expect(checked.text).toContain('working')
    expect(checked.text).toContain('Typo check')
  })

  test('past the nesting limit a chat is placed beside, and the agent is told', async () => {
    chatLinks.set({ parent: 'top', top: 'root' })
    fake.pluginAnswers.length = 0
    await start('helper')
    await run()
    expect(chatLinks.get().child).toBe('top')
    expect((fake.pluginAnswers.at(-1)![1] as { text: string }).text).toContain('nesting stops at 2')
  })

  test("what the user adds on the card goes with each chat's prompt", async () => {
    const asked = { chats: [typo, { title: 'Links', prompt: 'links' }], nest: true, report: false }
    fake.emit({ type: 'permissionRequest', turnId: 'turn1', requestId: 'p', toolName: 'mcp__tinkr__start_chat', summary: 's', appChange: { verb: 'start 2 chats', once: true, startChat: asked } })
    const message = chat.messages.find((m) => m.permission?.requestId === 'p')!
    fake.emit({ type: 'status', cli: { state: 'ok', path: '/claude', version: '2.1.331' }, auth: { state: 'subscription', plan: 'Claude Pro' }, models: [{ value: 'haiku', displayName: 'Haiku', description: '', efforts: [] }] })
    message.permission!.start = { nest: false, report: false, worktree: false, note: 'Be brief.', tab: 0, chats: [{ note: '', model: 'haiku', effort: null }, { note: 'Only README.', model: null, effort: null }] }
    await chat.respondToPermission('p', 'allow')
    fake.emit({ type: 'pluginRequest', turnId: 'turn1', requestId: 'r', action: 'startChat', ...asked })
    await settle()
    expect(fake.sent[1]).toMatchObject({ text: 'check\n\nAdditional instructions from the user:\nBe brief.', model: 'haiku' })
    expect(fake.sent[2].text).toBe('links\n\nAdditional instructions from the user:\nBe brief.\n\nOnly README.')
  })

  test('stopping the chat that started it stops it waiting', async () => {
    await start('helper')
    await run()
    await finish('turn1', 'parent', 'aborted')
    await finish('turn2', 'child')
    expect(fake.sent).toHaveLength(2)
  })
})

describe('started chats in a new worktree', () => {
  let chat: ReturnType<typeof useChat>
  let fake: FakeProvider
  let asked: string[][]
  beforeEach(async () => {
    setActivePinia(createPinia())
    chat = useChat()
    fake = new FakeProvider()
    await chat.connect(fake)
    await chat.setProject('/p')
    asked = []
    chat.setWorktreeMaker(async (source, name) => {
      asked.push([source, name])
      return { folder: `/p-${name.toLowerCase()}`, branch: `tinkr/${name.toLowerCase()}` }
    })
    await chat.send('please')
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 'parent', model: 'claude' })
  })
  const settle = () => new Promise((r) => setTimeout(r, 0))
  const wanted = { chats: [{ title: 'Typos', prompt: 'check' }], nest: true, report: false }
  const card = async (worktree: boolean) => {
    fake.emit({ type: 'permissionRequest', turnId: 'turn1', requestId: 'p', toolName: 'mcp__tinkr__start_chat', summary: 's', appChange: { verb: 'start a chat', once: true, startChat: wanted } })
    const message = chat.messages.find((m) => m.permission?.requestId === 'p')!
    message.permission!.start = { nest: true, report: false, worktree, note: '', tab: 0, chats: [{ note: '', model: null, effort: null }] }
    await chat.respondToPermission('p', 'allow')
  }
  const startChat = async () => {
    fake.emit({ type: 'pluginRequest', turnId: 'turn1', requestId: 'r', action: 'startChat', ...wanted })
    await settle()
  }

  test('ticked on the card: the chat works in the worktree made for it, and the agent is told where', async () => {
    await card(true)
    await startChat()
    expect(asked).toEqual([['/p', 'Typos']])
    expect(fake.sent.at(-1)).toMatchObject({ text: 'check', cwd: '/p-typos' })
    expect((fake.pluginAnswers.at(-1)![1] as { text: string }).text).toContain('in a new git worktree, /p-typos, on branch tinkr/typos')
  })

  test('not ticked, or no card at all (Bypass, a follow-up): no worktree', async () => {
    await card(false)
    await startChat()
    await startChat() // no card this time
    expect(asked).toEqual([])
    expect(fake.sent.slice(1).map((s) => s.cwd)).toEqual(['/p', '/p'])
  })

  test("if the worktree can't be made, that chat isn't started and the agent hears why", async () => {
    chat.setWorktreeMaker(async () => {
      throw new Error('git said no')
    })
    await card(true)
    await startChat()
    expect(fake.sent).toHaveLength(1)
    const answer = fake.pluginAnswers.at(-1)![1]
    expect(answer.isError).toBe(true)
    expect(answer.text).toContain('git said no')
  })

  test("a project's list has the chats of the worktrees made from it", async () => {
    worktreeRecords.add({ path: '/p-typos', source: '/p', branch: 'tinkr/typos', base: 'main', created: 1 })
    fake.chats.set('/p', [{ sessionId: 'a', title: 'Here', folder: '/p', lastModified: 1 }])
    fake.chats.set('/p-typos', [{ sessionId: 'b', title: 'There', folder: '/p-typos', lastModified: 2 }])
    await chat.refreshChats()
    expect(chat.chats.map((c) => c.sessionId)).toEqual(['b', 'a'])
    expect(chat.isHere('/p-typos')).toBe(false) // opened through its own folder
  })

  test('the picks of a chat not started yet carry over', () => {
    chat.newChat()
    chat.setAgent('codex')
    const picks = chat.draftChoices()
    chat.newChat()
    chat.applyDraftChoices(picks)
    expect(chat.agentId).toBe('codex')
    expect(chat.busyIn('/p')).toBe(true) // the parent's turn is still running there
    expect(chat.busyIn('/elsewhere')).toBe(false)
  })
})

describe('plugins following and messaging sub-agents', () => {
  const task = (over: Record<string, unknown> = {}) =>
    ({ id: 'a1', toolUseId: 'u1', kind: 'local_agent', description: 'look around', status: 'running', background: true, startedAt: 1, ...over }) as never
  const step = (s: Record<string, unknown>) => fake.emit({ type: 'subagentStep', turnId: 'turn1', toolUseId: 'u1', step: s as never })

  test('each tool call is told as it starts and ends, under the task’s id', async () => {
    await chat.send('go')
    fake.emit({ type: 'task', turnId: 'turn1', task: task() })
    const heard: [string, string, string | undefined][] = []
    const off = chat.onTaskStep((id, s) => heard.push([id.slice(id.indexOf('/') + 1), s.id, s.status]))
    step({ id: 't1', kind: 'tool', name: 'Bash', summary: 'ls', about: 'List the files', status: 'running' })
    step({ id: 'x1', kind: 'text', summary: 'thinking\naloud' })
    step({ id: 'm1', kind: 'text', name: 'message', summary: 'from a plugin' })
    step({ id: 't1', status: 'done' })
    off()
    step({ id: 't2', kind: 'tool', name: 'Read', summary: 'a.ts', status: 'running' })
    expect(heard).toEqual([['a1', 't1', 'running'], ['a1', 'x1', undefined], ['a1', 't1', 'done']])
    const id = `${chat.taskGroups[0]!.key}/a1`
    expect(taskSteps(chat.taskSources(), id)).toMatchObject([
      { id: 't1', kind: 'tool', tool: 'Bash', description: 'List the files', status: 'done', time: expect.any(Number) },
      { id: 'x1', kind: 'say', tool: '', description: 'thinking aloud', status: 'done' },
      { id: 't2', tool: 'Read', description: 'a.ts', status: 'running' },
    ])
    expect(taskSteps(chat.taskSources(), 'nope/a1')).toEqual([])
  })

  test('a message goes to the running turn and resolves when the sub-agent reads it', async () => {
    await chat.send('go')
    fake.emit({ type: 'task', turnId: 'turn1', task: task() })
    const id = `${chat.taskGroups[0]!.key}/a1`
    const sent = chat.sendToTask(id, 'wrap up', 'reports')
    await Promise.resolve()
    expect(fake.mailed[0]).toMatchObject({ turnId: 'turn1', taskId: 'a1', from: 'reports', text: 'wrap up' })
    fake.emit({ type: 'taskMessage', turnId: 'turn1', messageId: fake.mailed[0]!.messageId, delivered: true })
    await sent
  })

  test('a plugin stops a running task, and no other', async () => {
    await chat.send('go')
    fake.emit({ type: 'task', turnId: 'turn1', task: task() })
    const id = `${chat.taskGroups[0]!.key}/a1`
    const stopped: [string, string][] = []
    fake.stopTask = async (turnId: string, taskId: string) => void stopped.push([turnId, taskId])
    await chat.stopTaskFor(id)
    expect(stopped).toEqual([['turn1', 'a1']])
    await expect(chat.stopTaskFor(`${id}x`)).rejects.toThrow('no running Claude task')
    fake.emit({ type: 'task', turnId: 'turn1', task: task({ status: 'completed' }) })
    await expect(chat.stopTaskFor(id)).rejects.toThrow('no running Claude task')
  })

  test('a plugin sends to a chat that isn’t on screen, leaving the message box alone', async () => {
    await chat.send('first')
    const key = chat.taskGroups[0]?.key ?? chat.openChats()[0]!.conv.key
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 's1', model: 'm' })
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'success', durationMs: 1 })
    chat.newChat()
    chat.setDraft('half typed')
    // Left while idle, so it is loaded again from history, found by its key.
    fake.chats.set(undefined, [{ sessionId: 's1', title: 'first', folder: null, lastModified: 1 }])
    fake.transcripts.set('s1', [{ kind: 'user', text: 'first', attachments: [] }])
    await fake.connect()
    await new Promise((r) => setTimeout(r, 0))
    expect(await chat.sendToChat(key, 'from the plugin')).toBe(true)
    expect(fake.sent.at(-1)).toMatchObject({ sessionId: 's1', text: 'from the plugin' })
    expect(chat.draft).toBe('half typed')
    expect(await chat.sendToChat('nope', 'hi')).toBe(false)
  })

  test('it rejects for a task that isn’t running, and when the turn ends first', async () => {
    await chat.send('go')
    fake.emit({ type: 'task', turnId: 'turn1', task: task() })
    const id = `${chat.taskGroups[0]!.key}/a1`
    await expect(chat.sendToTask(`${id}x`, 'hi', 'p')).rejects.toThrow('no running Claude sub-agent')
    await expect(chat.sendToTask(id, ' ', 'p')).rejects.toThrow('empty')
    const sent = chat.sendToTask(id, 'hi', 'p')
    await Promise.resolve()
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'success', durationMs: 1 })
    await expect(sent).rejects.toThrow('before reading it')
  })

  test('“Always allow” is remembered and answers the other cards waiting on that tool', async () => {
    await chat.send('go')
    const ask = (requestId: string, fingerprint = 'f') =>
      fake.emit({ type: 'permissionRequest', turnId: 'turn1', requestId, toolName: 'mcp__tinkr__call_plugin_tool', summary: 'notes: search', appChange: { verb: 'x', once: false, allowAlways: { label: 'Always', plugin: 'notes', tool: 'search', fingerprint } } })
    ask('p1')
    ask('p2')
    ask('p3', 'other')
    await chat.respondToPermission('p1', 'allowAlways')
    expect(useSettings().allowedTools('notes')).toEqual({ search: 'f' })
    const states = chat.messages.flatMap((m) => (m.permission ? [[m.permission.requestId, m.permission.state]] : []))
    expect(states).toEqual([['p1', 'allowed'], ['p2', 'allowed'], ['p3', 'pending']])
  })
})

describe('handing a chat off', () => {
  let chat: ReturnType<typeof useChat>
  let fake: FakeProvider

  beforeEach(async () => {
    setActivePinia(createPinia())
    chat = useChat()
    fake = new FakeProvider()
    await chat.connect(fake)
    await fake.connect()
  })

  const ask = (action: string, over: Record<string, unknown> = {}) => fake.emit({ type: 'pluginRequest', turnId: 'turn1', requestId: action, action, ...over } as never)
  const settle = () => new Promise((r) => setTimeout(r, 0))
  const running = { id: 'a1', toolUseId: 'u1', kind: 'local_agent', description: 'look around', status: 'running', background: true, startedAt: 1 }

  const finish = (turnId: string, sessionId: string, over: Record<string, unknown> = {}) => fake.emit({ type: 'turnFinished', turnId, sessionId, outcome: 'success', durationMs: 1, ...over } as never)
  const start = (turnId: string, sessionId: string) => fake.emit({ type: 'turnStarted', turnId, sessionId, model: 'm' })
  const shown = () => chat.messages.map((m) => (m.handOff ? '---' : `${m.role}:${m.text}`)).filter((t) => t !== 'assistant:')
  async function talked() {
    await chat.send('build it')
    start('turn1', 's1')
    fake.emit({ type: 'text', turnId: 'turn1', text: 'done' })
    finish('turn1', 's1')
  }

  test('with no helpers, the same chat carries on in a new session and shows only a divider', async () => {
    expect(await chat.handOff()).toBe('There is nothing to hand off yet.')
    await talked()
    await chat.handOff()
    fake.emit({ type: 'text', turnId: 'turn2', text: 'CARRY ON: yes\nGoal: ship' })
    finish('turn2', 's1')
    await settle()
    expect(fake.sent.length).toBe(3)
    expect(fake.sent[2]!.sessionId).toBeNull()
    expect(fake.sent[2]!.text).toContain('Goal: ship')
    start('turn3', 's2')
    fake.emit({ type: 'text', turnId: 'turn3', text: 'going on' })
    finish('turn3', 's2')
    expect(chat.openChats().length).toBe(1)
    expect(chat.sessionId).toBe('s2')
    expect(shown()).toEqual(['user:build it', 'assistant:done', '---', 'assistant:going on'])
    expect(chatChain.of('s2')).toEqual(['s1', 's2'])
  })

  test('bypass carries over to the new session, and to the ones after it', async () => {
    await chat.setMode('bypass')
    await talked()
    for (const [turn, from, to] of [['turn2', 's1', 's2'], ['turn4', 's2', 's3']] as const) {
      await chat.handOff()
      fake.emit({ type: 'text', turnId: turn, text: 'CARRY ON: yes\nGoal: ship' })
      finish(turn, from)
      await settle()
      expect(fake.sent.at(-1)).toMatchObject({ sessionId: null, mode: 'bypass' })
      const next = `turn${fake.sent.length}`
      fake.emit({ type: 'turnStarted', turnId: next, sessionId: to, model: 'm', mode: 'bypass' })
      finish(next, to)
      await settle()
      expect(chat.mode).toBe('bypass')
    }
  })

  test('with no work waiting, the next message starts the new session, showing only what was typed', async () => {
    await talked()
    await chat.handOff()
    fake.emit({ type: 'text', turnId: 'turn2', text: 'CARRY ON: no\nGoal: ship' })
    finish('turn2', 's1')
    await settle()
    expect(fake.sent.length).toBe(2)
    await chat.send('and now?')
    expect(fake.sent[2]!.sessionId).toBeNull()
    expect(fake.sent[2]!.text).toContain('Goal: ship')
    expect(fake.sent[2]!.text).toEndWith('and now?')
    expect(shown()).toEqual(['user:build it', 'assistant:done', '---', 'user:and now?'])
  })

  test('with sub-agents, the talk with them is taken off the screen', async () => {
    await chat.send('build it')
    start('turn1', 's1')
    fake.emit({ type: 'task', turnId: 'turn1', task: running as never })
    finish('turn1', 's1')
    await chat.handOff()
    expect(fake.sent[1]!.text).toContain('sub-agent one message')
    fake.emit({ type: 'text', turnId: 'turn2', text: 'asking the helper' })
    ask('handOff', { turnId: 'turn2', brief: 'Goal: ship' })
    await settle()
    expect(fake.sent.length).toBe(2)
    fake.emit({ type: 'task', turnId: 'turn2', task: { ...running, status: 'completed' } as never })
    ask('handOff', { turnId: 'turn2', requestId: 'again', brief: 'Goal: ship' })
    await settle()
    finish('turn2', 's1')
    await settle()
    expect(fake.sent[2]!.sessionId).toBeNull()
    expect(shown().join()).not.toContain('asking the helper')
  })

  test('a long chat with helpers running is asked to wrap them up, in the open turn', async () => {
    prefs.handOffAt.set(100_000)
    await chat.send('build it')
    start('turn1', 's1')
    fake.emit({ type: 'task', turnId: 'turn1', task: running as never })
    fake.emit({ type: 'text', turnId: 'turn1', text: 'started a helper' })
    fake.emit({ type: 'replyFinished', turnId: 'turn1', contextTokens: 120_000 })
    await settle()
    expect(fake.steered.length).toBe(1)
    expect(fake.steered[0]!.text).toStartWith('This chat has passed the size')
    expect(fake.steered[0]!.text).toContain('sub-agent one message')
    fake.emit({ type: 'steered', turnId: 'turn1', messageId: fake.steered[0]!.messageId, state: 'taken' })
    fake.emit({ type: 'task', turnId: 'turn1', task: { ...running, status: 'completed' } as never })
    ask('handOff', { brief: 'Goal: ship' })
    await settle()
    finish('turn1', 's1', { contextTokens: 130_000 })
    await settle()
    expect(fake.sent.length).toBe(2)
    expect(fake.sent[1]!.sessionId).toBeNull()
    expect(fake.sent[1]!.text).toContain('Goal: ship')
    prefs.handOffAt.reset()
  })

  test('a kept chat stays, however long', async () => {
    chat.toggleKept('s1')
    await chat.send('build it')
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 's1', model: 'm' })
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'success', durationMs: 1, contextTokens: 900_000 })
    await settle()
    expect(fake.sent.length).toBe(1)
    chat.toggleKept('s1')
    expect(chat.isKept('s1')).toBe(false)
  })

  test('a chat past the size hands off by itself after its reply, once', async () => {
    prefs.handOffAt.set(100_000)
    await chat.send('build it')
    fake.emit({ type: 'turnStarted', turnId: 'turn1', sessionId: 's1', model: 'm' })
    fake.emit({ type: 'turnFinished', turnId: 'turn1', sessionId: 's1', outcome: 'success', durationMs: 1, contextTokens: 120_000 })
    await settle()
    expect(fake.sent.at(-1)!.text).toStartWith('This chat has passed the size')
    expect(chat.messages.some((m) => m.text.startsWith('This chat has passed'))).toBe(false)
    fake.emit({ type: 'turnFinished', turnId: 'turn2', sessionId: 's1', outcome: 'success', durationMs: 1, contextTokens: 130_000 })
    await settle()
    expect(fake.sent.length).toBe(2)
    prefs.handOffAt.reset()
  })
})
