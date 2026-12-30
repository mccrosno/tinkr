// `api.app.onDidRunTool` / `onDidSendMessage`, the chat parts of `api.agent`, `api.usage.chat`
// and `api.ui.composer`. Scrolling to a message and the box's caret need the running app.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import type { AgentEvent, AgentProvider, ChatSummary } from '../src/agent/types'
import { approvalPrompt } from '../src/plugins/approval'
import type { ComposerState, PluginManifest } from '../src/plugins/api'
import { createApi } from '../src/plugins/host'
import { useChat } from '../src/stores/chat'
import { createComposerHub } from '../src/ui/composerState'
import { FakeFs } from './fakeFs'

let emit: (e: AgentEvent) => void
let saved: ChatSummary[]
let turns: number
let steered: string[]
let chat: ReturnType<typeof useChat>

beforeEach(async () => {
  setActivePinia(createPinia())
  saved = []
  turns = 0
  steered = []
  const provider = {
    onEvent: (listener: (e: AgentEvent) => void) => ((emit = listener), () => {}),
    connect: async () => {},
    send: async () => `t${++turns}`,
    steer: async (_turn: string, messageId: string) => void steered.push(messageId),
    listChats: async () => saved,
    listAgents: async () => [],
  } as unknown as AgentProvider
  chat = useChat()
  await chat.connect(provider)
  emit({ type: 'connected' })
  emit({ type: 'status', cli: { state: 'ok', path: 'claude', version: '1' }, auth: { state: 'signedIn' }, models: [] } as unknown as AgentEvent)
  await settle()
})

const settle = () => new Promise((r) => setTimeout(r, 0))
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const plugin = (...permissions: NonNullable<PluginManifest['permissions']>) =>
  createApi({ name: 'p', manifest: { name: 'p', permissions }, dir: null, builtIn: false }, new FakeFs({}))
const started = (turnId = 't1', sessionId = 's1') => emit({ type: 'turnStarted', turnId, sessionId, model: 'm' })
const finished = (turnId = 't1', more: Partial<Extract<AgentEvent, { type: 'turnFinished' }>> = {}) =>
  emit({ type: 'turnFinished', turnId, sessionId: 's1', outcome: 'success', durationMs: 1, ...more })

describe('permissions', () => {
  test('the chat parts need "agent", usage "usage", the message box "ui"', () => {
    const { api } = plugin()
    const refused: [string, (() => unknown)[]][] = [
      ['agent', [
        () => api.agent.onDidRunTool(() => {}),
        () => api.agent.chats(),
        () => api.agent.onDidChangeChats(() => {}),
        () => api.agent.openChat('s'),
        () => api.agent.messages(),
        () => api.agent.onDidChangeMessages(() => {}),
        () => api.agent.revealMessage('1'),
        () => api.agent.todos(),
        () => api.agent.onDidChangeTodos(() => {}),
      ]],
      ['usage', [() => api.usage.chat(), () => api.usage.onDidChange(() => {})]],
      ['ui', [() => api.ui.composer(), () => api.ui.onDidChangeComposer(() => {})]],
    ]
    for (const [permission, calls] of refused) {
      for (const call of calls) expect(call).toThrow(`needs "${permission}" in the "permissions" list of p/plugin.json`)
    }
    expect(() => api.app.onDidRunTool(() => {})).not.toThrow()
    expect(() => api.app.onDidSendMessage(() => {})).not.toThrow()
  })

  test('the user is told that "usage" covers each chat', () => {
    expect(approvalPrompt({ name: 'p' }, '/p', { permissions: ['usage'], again: false }).message).toContain("each open chat's context size, tokens, estimated cost and what fills the context")
  })
})

describe('tool calls', () => {
  test('are reported as they start and end; only the agent one says what was given', async () => {
    const { api, disposeAll } = plugin('agent')
    const plain: unknown[] = []
    const full: { name: string; status: string; summary: string }[] = []
    api.app.onDidRunTool((t) => plain.push(t))
    api.agent.onDidRunTool((t) => full.push(t))
    await chat.send('go')
    started()
    emit({ type: 'toolUse', turnId: 't1', toolUseId: 'a', name: 'Bash', summary: 'cat secret' })
    emit({ type: 'toolResult', turnId: 't1', toolUseId: 'a', isError: true })
    emit({ type: 'toolResult', turnId: 't1', toolUseId: 'a', isError: true }) // told once
    emit({ type: 'toolUse', turnId: 't1', toolUseId: 'q', name: 'AskUserQuestion', summary: 'Which secret?' })
    finished() // cuts the question's call off

    const chatId = api.app.chat().id
    expect(plain[0]).toEqual({ chatId, agent: 'claude', sessionId: 's1', turnId: 't1', toolUseId: 'a', name: 'Bash', status: 'running', onScreen: true })
    expect(JSON.stringify(plain)).not.toContain('secret')
    expect(full.map((t) => [t.name, t.status, t.summary])).toEqual([
      ['Bash', 'running', 'cat secret'],
      ['Bash', 'error', 'cat secret'],
      ['AskUserQuestion', 'running', ''],
      ['AskUserQuestion', 'done', ''],
    ])

    disposeAll()
    await chat.send('again')
    emit({ type: 'toolUse', turnId: 't2', toolUseId: 'b', name: 'Read', summary: 'x' })
    expect(full).toHaveLength(4)
  })
})

describe('sent messages', () => {
  test('one is told when it joins the chat, without what it says', async () => {
    const { api } = plugin()
    const sent: unknown[] = []
    api.app.onDidSendMessage((s) => sent.push(s))
    await chat.send('a secret')
    const chatId = api.app.chat().id
    expect(sent).toEqual([{ chatId, agent: 'claude', sessionId: null, onScreen: true }])
    started()
    await chat.send('and another') // queued, handed to the turn
    expect(sent).toHaveLength(1)
    emit({ type: 'steered', turnId: 't1', messageId: steered[0]!, state: 'taken' })
    expect(sent[1]).toEqual({ chatId, agent: 'claude', sessionId: 's1', onScreen: true })
  })

  // Otherwise a plugin sending from this listener would loop, each time a paid turn.
  test("a plugin's own message isn't told as the user's", async () => {
    const { api } = plugin('agent')
    const sent: unknown[] = []
    api.app.onDidSendMessage((s) => sent.push(s))
    expect(await api.agent.send('from a plugin')).toBe(true)
    expect(sent).toEqual([])
  })
})

describe('open chats', () => {
  test('rows leave out questions, permission cards and empty replies', async () => {
    const { api } = plugin('agent')
    await chat.send('hello')
    started()
    emit({ type: 'toolUse', turnId: 't1', toolUseId: 'q', name: 'AskUserQuestion', summary: 'Which secret?' })
    emit({ type: 'permissionRequest', turnId: 't1', requestId: 'p1', toolName: 'AskUserQuestion', summary: 'secret', questions: [] })
    emit({ type: 'permissionRequest', turnId: 't1', requestId: 'p2', toolName: 'Bash', summary: 'secret command' })
    emit({ type: 'artifact', turnId: 't1', artifact: { id: 'i', kind: 'image', title: 'Shot', mediaType: 'image/png', data: 'AAAA' } })
    emit({ type: 'artifact', turnId: 't1', artifact: { id: 'h', kind: 'html', title: '', html: '<p>hi</p>' } })
    emit({ type: 'text', turnId: 't1', text: 'Done.' })
    finished()
    const rows = api.agent.messages()
    expect(rows.map(({ key: _, ...row }) => row)).toEqual([
      { role: 'user', text: 'hello' },
      { role: 'tool', text: '', tool: { name: 'AskUserQuestion', summary: '', status: 'done' } },
      { role: 'artifact', text: '', artifact: { kind: 'image', title: 'Shot', src: 'data:image/png;base64,AAAA' } },
      { role: 'artifact', text: '', artifact: { kind: 'page', html: '<p>hi</p>' } },
      { role: 'assistant', text: 'Done.' },
    ])
    expect(JSON.stringify(rows)).not.toContain('secret')
    expect(rows[0]!.key).toBe(String(chat.messages[0]!.id))
    expect(api.agent.messages(api.app.chat().id)).toEqual(rows)
    expect(api.agent.messages('chat-nope')).toEqual([])
  })

  test('the list has the saved chats and the open ones not saved yet, with their status', async () => {
    saved = [{ sessionId: 'old', title: 'An old one', folder: null, lastModified: 1 }]
    await chat.refreshChats()
    const { api } = plugin('agent')
    const seen: string[][] = []
    api.agent.onDidChangeChats((list) => seen.push(list.map((c) => `${c.title}:${c.status}`)))
    const old = { id: null, sessionId: 'old', title: 'An old one', folder: null, agent: 'claude' as const, status: 'idle' as const, onScreen: false }
    expect(api.agent.chats()).toEqual([old]) // the empty chat on screen isn't one yet

    await chat.send('new work')
    await nextTick()
    const first = api.app.chat().id
    expect(api.agent.chats()).toEqual([{ id: first, sessionId: null, title: 'new work', folder: null, agent: 'claude', status: 'running', onScreen: true }, old])
    started()
    emit({ type: 'permissionRequest', turnId: 't1', requestId: 'p1', toolName: 'Bash', summary: 'rm' })
    await nextTick()
    expect(seen.at(-1)).toEqual(['new work:waiting', 'An old one:idle'])
    chat.newChat()
    finished()
    expect(api.agent.chats()[0]).toMatchObject({ id: first, sessionId: 's1', status: 'unseen', onScreen: false })
    await expect(api.agent.openChat('nope')).rejects.toThrow(/there's no chat "nope"/)
  })

  test('changes to rows are told a few times a second at most, and stop on unload', async () => {
    const { api, disposeAll } = plugin('agent')
    const told: string[] = []
    await chat.send('go')
    started()
    api.agent.onDidChangeMessages((id) => told.push(id))
    const chatId = api.app.chat().id
    emit({ type: 'text', turnId: 't1', text: 'a' })
    await wait(20)
    expect(told).toEqual([chatId])
    for (let i = 0; i < 20; i++) {
      emit({ type: 'text', turnId: 't1', text: 'b' })
      await wait(2)
    }
    expect(told).toHaveLength(1)
    await wait(300)
    expect(told).toEqual([chatId, chatId])
    emit({ type: 'permissionRequest', turnId: 't1', requestId: 'p1', toolName: 'Bash', summary: 'ls' })
    await wait(300)
    expect(told).toHaveLength(2) // a card isn't a row
    disposeAll()
    emit({ type: 'text', turnId: 't1', text: 'c' })
    await wait(300)
    expect(told).toHaveLength(2)
  })

  test('the to-do list, as it changes', async () => {
    const { api } = plugin('agent')
    const told: unknown[] = []
    api.agent.onDidChangeTodos((id, todos) => told.push([id, todos]))
    await chat.send('go')
    started()
    await nextTick()
    expect(told).toEqual([])
    emit({ type: 'todos', turnId: 't1', items: [{ text: 'Look', doing: 'Looking', status: 'in_progress' }] })
    await nextTick()
    const chatId = api.app.chat().id
    expect(api.agent.todos()).toEqual([{ text: 'Look', status: 'in_progress' }])
    expect(told).toEqual([[chatId, [{ text: 'Look', status: 'in_progress' }]]])
    finished()
    await chat.send('next') // a new turn starts without a list
    await nextTick()
    expect(told.at(-1)).toEqual([chatId, []])
  })
})

describe('what a chat has used', () => {
  test("adds up each turn's own cost and tokens, and is current when the listener runs", async () => {
    const { api } = plugin('usage')
    const empty = { sessionId: null, contextPercent: null, costUsd: null, turns: 0, tokens: null, compactions: 0, compacting: false, compactsAt: null }
    expect(api.usage.chat()).toMatchObject(empty)
    const seen: unknown[] = []
    api.usage.onDidChange((id) => seen.push([api.usage.chat(id)!.turns, api.usage.chat(id)!.compactions]))
    const tokens = { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }
    await chat.send('one')
    started()
    finished('t1', { costUsd: 5, turnCostUsd: 0.5, tokens, contextPercent: 10 })
    await chat.send('two')
    emit({ type: 'compacting', turnId: 't2', active: true })
    expect(api.usage.chat()!.compacting).toBe(true)
    emit({ type: 'compacted', turnId: 't2', trigger: 'auto', preTokens: 100 })
    finished('t2', { costUsd: 5.25, turnCostUsd: 0.25, tokens })
    expect(api.usage.chat()).toMatchObject({ sessionId: 's1', contextPercent: 10, costUsd: 0.75, turns: 2, compactions: 1, compacting: false, tokens: { input: 2, output: 4, cacheRead: 6, cacheWrite: 8 } })
    expect(seen).toEqual([[1, 0], [1, 1], [2, 1]])
    expect(api.usage.chat('chat-nope')).toBeNull()
  })
})

describe('the message box', () => {
  test('is read at most once a frame, only while someone listens', () => {
    let frames: (() => void)[] = []
    let reads = 0
    let now: ComposerState = { focused: false, length: 0, caret: null }
    const hub = createComposerHub(
      (fn) => (frames.push(fn), () => (frames = frames.filter((f) => f !== fn))),
      () => ({ focused: false, length: 7, caret: null }),
    )
    const frame = () => frames.splice(0).forEach((f) => f())
    expect(hub.state().length).toBe(7) // no box: what's waiting to be sent
    const detach = hub.attach({ state: () => (reads++, now) })
    hub.changed()
    expect([frames.length, reads]).toEqual([0, 0])

    const seen: number[] = []
    const off = hub.subscribe((s) => seen.push(s.length))
    reads = 0
    now = { focused: true, length: 1, caret: { x: 1, y: 2, height: 3 } }
    hub.changed()
    hub.changed()
    expect(frames).toHaveLength(1)
    frame()
    expect([seen, reads]).toEqual([[1], 1])
    hub.changed()
    frame()
    expect(seen).toEqual([1]) // nothing differs
    detach()
    frame()
    expect(seen).toEqual([1, 7])
    hub.changed()
    off()
    expect(frames).toHaveLength(0)
  })

  test('api.ui.composer says how much is waiting, not what', () => {
    chat.setDraft('secret')
    expect(plugin('ui').api.ui.composer()).toEqual({ focused: false, length: 6, caret: null })
  })
})
