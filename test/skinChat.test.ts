// The chat's three views as skin targets (docs/design/skins-3.1.0.md §5, §6.4): view:composer,
// view:chatlog and view:message. Pure builders and helpers without a page; every fixture
// conforming with Tinkr's own template skin; patches through the fixtures; ports keeping what
// Vue put in them; and rows keeping their VM while their message is unchanged.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createBinder } from '../src/kit/model/bundle'
import { benchTable, runMessageBench } from '../src/kit/skin/bench'
import { BUDGETS } from '../src/kit/skin/budget'
import { hostSkin, type HostOptions } from '../src/kit/skin/host'
import { SkinRegistry } from '../src/kit/skin/registry'
import { chatLogTarget, chatLogVM, CHATLOG_FIXTURE_INPUTS, CHATLOG_OPTIONAL_PORTS, CHATLOG_PORTS } from '../src/kit/skin/targets/chatlog'
import { COMPOSER_EXAMPLE_INPUT, COMPOSER_PORTS, composerTarget, composerVM, type ComposerActions } from '../src/kit/skin/targets/composer'
import { MESSAGE_FIXTURE_INPUTS, MESSAGE_KINDS, MESSAGE_OPTIONAL_PORTS, MESSAGE_PORTS, messageTarget, messageVM, rowAttrs, type MessageActions } from '../src/kit/skin/targets/message'
import { stopTarget } from '../src/kit/skin/targets/stop'
import type { SkinTarget } from '../src/kit/skin/types'
import { chatLogInput, logState, welcome } from '../src/views/chatlog/input'
import { composerInput, queueHint, sendHint, shownAgentName } from '../src/views/composer/input'
import { createRowMemo, groupState, kindOf, rowInput, rowItems, rowKey, sameInput, type LogRow, type RowContext } from '../src/views/message/input'
import type { ChatMessage } from '../src/stores/chat'
import { installDom } from './dom'
import { mountVue } from './vueDom'

let dom: ReturnType<typeof installDom>
beforeAll(() => void (dom = installDom()))
afterAll(() => dom.uninstall())

const TARGETS: SkinTarget<any>[] = [composerTarget, chatLogTarget, messageTarget]
const PORTS: Record<string, readonly string[]> = {
  'view:composer': COMPOSER_PORTS,
  'view:chatlog': [...CHATLOG_PORTS, ...CHATLOG_OPTIONAL_PORTS],
  'view:message': [...MESSAGE_PORTS, ...MESSAGE_OPTIONAL_PORTS],
}

function registry() {
  const r = new SkinRegistry({ log() {}, notify() {} })
  for (const t of [...TARGETS, stopTarget]) r.addTarget(t)
  return r
}

function portsFor(target: string) {
  const ports: Record<string, HTMLElement> = {}
  for (const name of PORTS[target] ?? []) {
    const p = document.createElement('div')
    p.className = 'tk-port'
    p.setAttribute('data-tk-port', name)
    p.append(document.createElement('span')) // what Vue would have teleported in
    ports[name] = p
  }
  return ports
}

function mount<VM>(r: SkinRegistry, target: string, vm: VM, extra: Partial<HostOptions<VM>> = {}) {
  const abort = new AbortController()
  let current = vm
  const box = document.createElement('div')
  document.body.append(box)
  const ports = portsFor(target)
  const host = hostSkin<VM>({ registry: r, target, vm: () => current, binder: createBinder(), ports, signal: abort.signal, scoped: true, trustDefault: false, frame: () => () => {}, ...extra })
  box.append(host.el)
  return {
    host,
    box,
    ports,
    set(next: VM) {
      current = next
      host.patch()
    },
    dispose() {
      abort.abort()
      box.remove()
    },
  }
}

// ---- view:composer ------------------------------------------------------------------------

const composerActs = (calls: string[]): ComposerActions => ({ attach: () => void calls.push('attach') })

describe('view:composer: the builder', () => {
  const state = { blocker: null, busy: false, canSubmit: true, agentId: 'claude', agentLabel: 'Claude', canChangeAgent: true, steering: true, contextPercent: 42, sendKey: 'Ctrl+Enter', newLineKey: 'Enter', labels: 'icons' as const }

  test('Send, Attach and the meter carry the test ids and parts the e2e scripts and themes look for', () => {
    const vm = composerVM(composerInput(state), composerActs([]))
    expect(vm.root.attrs).toEqual({ 'data-tk-part': 'chat.toolbar' })
    expect(vm.attach.button.attrs).toMatchObject({ type: 'button', 'aria-label': 'Attach files', title: 'Attach any file', disabled: null, 'data-testid': 'attach', 'data-tk-part': 'chat.attach' })
    expect(vm.send!.button.attrs).toMatchObject({ type: 'submit', 'aria-label': 'Send', title: 'Send (Ctrl+Enter)\nEnter for a new line', disabled: null, 'data-testid': 'send', 'data-tk-part': 'chat.send' })
    expect(vm.send!.button.needs).toBe('button')
    expect(vm.context!.meter.attrs).toMatchObject({ role: 'img', 'aria-label': 'Context 42% full', 'data-testid': 'context-used' })
    expect(vm.context!.full).toBe(false)
    expect(vm.queueAdd).toBeNull()
  })

  test('Send is off with nothing to send; Attach is off while the chat is blocked', () => {
    const vm = composerVM(composerInput({ ...state, canSubmit: false, blocker: 'Claude Code is not installed' }), composerActs([]))
    expect(vm.send!.button.attrs.disabled).toBe('')
    expect(vm.attach.button.attrs.disabled).toBe('')
  })

  test('while a reply runs there is no Send; a message that is ready can be queued', () => {
    const idle = composerVM(composerInput({ ...state, busy: true, canSubmit: false }), composerActs([]))
    expect(idle.send).toBeNull()
    expect(idle.queueAdd).toBeNull()
    expect(idle.busy).toBe(true)
    const ready = composerVM(composerInput({ ...state, busy: true }), composerActs([]))
    expect(ready.queueAdd!.button.attrs).toMatchObject({ type: 'submit', 'aria-label': 'Queue message', 'data-testid': 'queue-add', title: "Add at Claude's next step (Ctrl+Enter)" })
    expect(queueHint(false, 'Enter')).toBe('Send after this reply (Enter)')
    expect(queueHint(true, 'Enter')).toBe("Add at Claude's next step (Enter)")
    expect(queueHint(true, 'Enter', 'codex')).toBe('Add to this turn, after the reply (Enter)')
  })

  test('the context meter is "full" from 80%', () => {
    expect(composerVM(composerInput({ ...state, contextPercent: 79 }), composerActs([])).context!.full).toBe(false)
    expect(composerVM(composerInput({ ...state, contextPercent: 80 }), composerActs([])).context!.full).toBe(true)
    expect(composerVM(composerInput({ ...state, contextPercent: null }), composerActs([])).context).toBeNull()
  })

  test('the agent\'s name shows only for another agent that can\'t be changed', () => {
    expect(shownAgentName({ canChangeAgent: true, agentId: 'codex', agentLabel: 'Codex' })).toBeNull()
    expect(shownAgentName({ canChangeAgent: false, agentId: 'claude', agentLabel: 'Claude' })).toBeNull()
    expect(shownAgentName({ canChangeAgent: false, agentId: 'codex', agentLabel: 'Codex' })).toBe('Codex')
    const vm = composerVM(composerInput({ ...state, canChangeAgent: false, agentId: 'codex', agentLabel: 'Codex' }), composerActs([]))
    expect(vm.agentName!.label.attrs['data-testid']).toBe('agent-name')
  })

  test('Attach runs its action; the labels follow "Controls show"', () => {
    const calls: string[] = []
    const vm = composerVM(composerInput({ ...state, labels: 'both' }), composerActs(calls))
    vm.attach.button.on.click!(new Event('click'), document.createElement('button'))
    expect(calls).toEqual(['attach'])
    expect(vm.attach.showLabel).toBe(true)
    expect(composerVM(composerInput(state), composerActs([])).attach.showLabel).toBe(false)
  })

  test('a change keeps what didn\'t change (structural sharing)', () => {
    const a = composerVM(composerInput(state), composerActs([]))
    const b = composerVM(composerInput({ ...state, contextPercent: 50 }), composerActs([]), a)
    expect(b).not.toBe(a)
    expect(b.attach).toBe(a.attach)
    expect(b.send).toBe(a.send)
    expect(composerVM(composerInput(state), composerActs([]), a)).toBe(a)
    expect(sendHint('Enter', 'Shift+Enter')).toBe('Send (Enter)\nShift+Enter for a new line')
  })
})

// ---- view:chatlog -------------------------------------------------------------------------

describe('view:chatlog: the builder and its helpers', () => {
  const base = { openingChat: false, messages: 0, sessionId: null, currentProject: null, blocker: null }

  test('the state is the template\'s own choice, in order', () => {
    expect(logState({ ...base, openingChat: true, messages: 3 })).toBe('opening')
    expect(logState({ ...base, currentProject: 'p1' })).toBe('project')
    expect(logState({ ...base, currentProject: 'p1', sessionId: 's' })).toBe('empty')
    expect(logState(base)).toBe('empty')
    expect(logState({ ...base, blocker: 'Not installed' })).toBe('log')
    expect(logState({ ...base, messages: 2 })).toBe('log')
  })

  test('the welcome says the same words as the Vue template, with the folder\'s name apart', () => {
    const claude = { agentId: 'claude', agentLabel: 'Claude', folderName: 'tinkr', askKey: 'Ctrl+L' }
    expect(welcome(claude)).toEqual({ before: 'Claude works in ', name: 'tinkr', after: '. Its edits show up as diffs you accept or reject. Select code in the editor to ask about it (Ctrl+L).' })
    expect(welcome({ ...claude, askKey: null }).after).toBe('. Its edits show up as diffs you accept or reject. Select code in the editor to ask about it.')
    expect(welcome({ ...claude, folderName: null })).toEqual({ before: 'Chat with Claude, and paste or drop images and files to ask about them. Open a folder to let it read and edit your code.', name: '', after: '' })
    expect(welcome({ ...claude, agentId: 'codex', agentLabel: 'Codex' })).toEqual({ before: 'Codex works in ', name: 'tinkr', after: ". It asks before changing files or running commands. Its changes aren't shown as diffs." })
    expect(welcome({ ...claude, agentId: 'codex', agentLabel: 'Codex', folderName: null }).before).toBe("Codex chats without a folder. It asks before changing files or running commands. Its changes aren't shown as diffs.")
  })

  test('the VM has the scroller as a region with its part, and the welcome only when empty', () => {
    const src = { ...base, agentId: 'claude', agentLabel: 'Claude', folderName: 'tinkr', askKey: null, rows: 0 }
    const empty = chatLogVM(chatLogInput(src))
    expect(empty.state).toBe('empty')
    expect(empty.empty).toMatchObject({ title: 'What are we building?', name: 'tinkr' })
    expect(empty.scroller.needs).toBe('region')
    expect(empty.scroller.attrs).toEqual({ 'data-tk-part': 'chat.messages' })
    const log = chatLogVM(chatLogInput({ ...src, messages: 4, rows: 3 }), empty)
    expect(log.empty).toBeNull()
    expect(log.count).toBe(3)
    expect(log.scroller).toBe(empty.scroller)
  })

  test('the same input gives the same VM', () => {
    const a = chatLogVM(CHATLOG_FIXTURE_INPUTS.long!)
    expect(chatLogVM(CHATLOG_FIXTURE_INPUTS.long!, a)).toBe(a)
  })
})

// ---- view:message -------------------------------------------------------------------------

let nextId = 100
const msg = (over: Partial<ChatMessage>): ChatMessage => ({ id: nextId++, role: 'assistant', text: '', ...over })
const asRow = (message: ChatMessage): LogRow => ({ kind: 'message', message })
const ctx = (over: Partial<RowContext> = {}): RowContext => ({
  streamingId: null,
  replies: new Set<number>(),
  opened: new Set<number>(),
  hasSession: true,
  busy: false,
  branching: false,
  rewindAsking: false,
  agentId: 'claude',
  formatMeta: (d) => `${d.durationMs} ms`,
  ...over,
})
const acts = (calls: string[] = []): MessageActions => ({
  contextMenu: (id) => void calls.push(`menu ${id}`),
  toggleGroup: (id) => void calls.push(`toggle ${id}`),
  fork: (id) => void calls.push(`fork ${id}`),
  rewind: (id, el) => void calls.push(`rewind ${id} ${el.tagName}`),
  signIn: () => void calls.push('signIn'),
})
const tool = (id: number, status: 'running' | 'done' | 'error' = 'done', name = 'Read'): ChatMessage => msg({ id, role: 'tool', tool: { id: `t${id}`, name, summary: 'a.ts', status } })

describe('view:message: which kind a message is', () => {
  test('every role, as the chain in ChatView\'s template picks it', () => {
    expect(kindOf(msg({ role: 'user' }))).toBe('user')
    expect(kindOf(msg({ role: 'assistant' }))).toBe('assistant')
    expect(kindOf(tool(1))).toBe('tool')
    expect(kindOf(msg({ role: 'permission', permission: { requestId: 'r', toolName: 'Bash', summary: 'ls', state: 'pending' } as ChatMessage['permission'] }))).toBe('permission')
    expect(kindOf(msg({ role: 'permission', permission: { requestId: 'r', toolName: 'AskUserQuestion', summary: '', questions: [], state: 'pending' } as unknown as ChatMessage['permission'] }))).toBe('permission')
    expect(kindOf(msg({ role: 'spawn', spawn: { key: 'k', title: 't', helper: false } }))).toBe('spawn')
    expect(kindOf(msg({ role: 'notice' }))).toBe('notice')
    expect(kindOf(msg({ role: 'artifact', artifact: { kind: 'memory' } as ChatMessage['artifact'] }))).toBe('artifact')
    expect(kindOf(msg({ role: 'local' }))).toBe('local')
    expect(kindOf(msg({ role: 'error' }))).toBe('error')
    // What the template's chain also ends in the error box for.
    expect(kindOf(msg({ role: 'tool' }))).toBe('error')
    expect(kindOf(msg({ role: 'artifact' }))).toBe('error')
  })

  test('the kinds are the ones the contract names', () => {
    expect([...MESSAGE_KINDS].sort()).toEqual(['artifact', 'assistant', 'error', 'local', 'notice', 'permission', 'spawn', 'tool', 'tools', 'user'])
  })
})

describe('view:message: a row\'s input and VM', () => {
  test('a user\'s message is a bubble with Fork, and Rewind while nothing runs', () => {
    const m = msg({ role: 'user', text: 'hi', messageId: 'u1' })
    const idle = rowInput(asRow(m), ctx())
    expect(idle).toMatchObject({ kind: 'user', role: 'user', bubble: true, footer: true, fork: { disabled: false }, rewind: { disabled: false } })
    expect(rowInput(asRow(m), ctx({ busy: true })).rewind).toBeNull()
    expect(rowInput(asRow(m), ctx({ branching: true })).fork).toEqual({ disabled: true })
    expect(rowInput(asRow(m), ctx({ rewindAsking: true })).rewind!.disabled).toBe(true)
    expect(rowInput(asRow(m), ctx({ hasSession: false })).fork).toBeNull()
    expect(rowInput(asRow({ ...m, messageId: undefined }), ctx()).fork).toBeNull()
    expect(rowInput(asRow(m), ctx({ agentId: 'codex' })).rewind!.title).toContain('files stay as they are')
    expect(rowInput(asRow({ ...m, text: '' }), ctx()).bubble).toBe(false)
  })

  test('a message of helper chats\' replies is folds only: no bubble, no buttons', () => {
    const text = '<helper-reply chat="Docs">\nDone.\n</helper-reply>\nTinkr passed on what helper chats you started replied.'
    expect(rowInput(asRow(msg({ role: 'user', text, messageId: 'u2' })), ctx())).toMatchObject({ kind: 'user', bubble: false, footer: false, fork: null, rewind: null })
  })

  test('an assistant row\'s line and Copy button come from its turn, and the text is not in the VM', () => {
    const streaming = msg({ role: 'assistant', text: 'Thinking about it' })
    const live = rowInput(asRow(streaming), ctx({ streamingId: streaming.id }))
    expect(live).toMatchObject({ kind: 'assistant', streaming: true, footer: false, meta: '', outcome: null })
    const done = msg({ role: 'assistant', text: 'Done', done: { outcome: 'aborted', durationMs: 3000 } })
    expect(rowInput(asRow(done), ctx())).toMatchObject({ streaming: false, footer: true, meta: '3000 ms', outcome: 'aborted' })
    const copied = msg({ role: 'assistant', text: 'x' })
    expect(rowInput(asRow(copied), ctx({ replies: new Set([copied.id]) })).footer).toBe(true)
    // No field of any VM carries the reply's words.
    const vm = messageVM(rowInput(asRow({ ...streaming, text: 'a very long reply '.repeat(100) }), ctx()), acts())
    expect(JSON.stringify(vm, (_k, v) => (typeof v === 'function' ? undefined : v))).not.toContain('a very long reply')
  })

  test('tool lines are rows of their own; with step by step progress on, runs fold into one group', () => {
    expect(rowInput(asRow(tool(1)), ctx()).kind).toBe('tool')
    const row: LogRow = { kind: 'tools', id: 7, tools: [tool(7, 'done', 'Read'), tool(8, 'done', 'Grep'), tool(9, 'error', 'Bash')] }
    const input = rowInput(row, ctx())
    expect(input).toMatchObject({ id: 7, kind: 'tools', role: null, group: { state: 'error', open: false, count: 3 } })
    expect(input.group!.summary).toBe('Read 1 file, searched 1 time, ran 1 command')
    expect(rowInput(row, ctx({ opened: new Set([7]) })).group!.open).toBe(true)
    expect(groupState([tool(1, 'done'), tool(2, 'running'), tool(3, 'error')])).toBe('running')
    expect(groupState([tool(1, 'done'), tool(2, 'done')])).toBe('done')
    const vm = messageVM(input, acts())
    expect(vm.root.attrs).toEqual({ 'data-tk-part': 'chat.toolGroup', 'data-tk-state': 'error' })
    expect(vm.group).toMatchObject({ summary: input.group!.summary, chevron: '▸', state: 'error' })
    expect(vm.group!.head.attrs['aria-expanded']).toBe('false')
    expect(messageVM(rowInput(row, ctx({ opened: new Set([7]) })), acts()).group).toMatchObject({ chevron: '▾' })
  })

  test('a gallery is one artifact row with its cards counted', () => {
    const row: LogRow = { kind: 'gallery', id: 30, cards: [msg({ id: 30, role: 'artifact' }), msg({ id: 31, role: 'artifact' })] }
    expect(rowInput(row, ctx())).toMatchObject({ id: 30, kind: 'artifact', role: 'artifact', count: 2 })
    expect(rowKey(row)).toBe('gallery-30')
    expect(rowKey(asRow(msg({ id: 5 })))).toBe('5')
  })

  test('the root says what the Vue row does: part, role, state, outcome and the request it holds', () => {
    const permission = messageVM(rowInput(asRow(msg({ id: 40, role: 'permission', permission: { requestId: 'req-9', toolName: 'Bash', summary: 'ls', state: 'pending' } as ChatMessage['permission'] })), ctx()), acts())
    expect(permission.root.key).toBe('40')
    expect(permission.root.attrs).toEqual({ 'data-tk-part': 'chat.message', 'data-tk-role': 'permission', 'data-outcome': null, 'data-request': 'req-9', 'data-tk-state': null })
    const streaming = messageVM(MESSAGE_FIXTURE_INPUTS.assistantStreaming!, acts())
    expect(streaming.root.attrs['data-tk-state']).toBe('streaming')
    expect(rowAttrs({ kind: 'tools', role: null, streaming: false, outcome: null, requestId: null, groupState: 'done' })['data-tk-state']).toBeNull()
  })

  test('the box round the content says bubble or local; notices and errors carry their words', () => {
    expect(messageVM(MESSAGE_FIXTURE_INPUTS.user!, acts()).content.attrs['data-tk-part']).toBe('chat.bubble')
    expect(messageVM(MESSAGE_FIXTURE_INPUTS.local!, acts()).content.attrs['data-tk-part']).toBe('chat.local')
    expect(messageVM(MESSAGE_FIXTURE_INPUTS.assistantDone!, acts()).content.attrs['data-tk-part']).toBeNull()
    expect(messageVM(MESSAGE_FIXTURE_INPUTS.notice!, acts()).notice).toMatchObject({ text: 'Compacted the chat: 38% of the context is free.' })
    expect(messageVM(MESSAGE_FIXTURE_INPUTS.notice!, acts()).notice!.status.attrs.role).toBe('status')
    const signedOut = messageVM(MESSAGE_FIXTURE_INPUTS.errorSignIn!, acts())
    expect(signedOut.error!.signIn!.button.attrs['data-testid']).toBe('sign-in-again')
    expect(messageVM(MESSAGE_FIXTURE_INPUTS.error!, acts()).error!.signIn).toBeNull()
    expect(messageVM(MESSAGE_FIXTURE_INPUTS.localPending!, acts())).toMatchObject({ thinking: 'Thinking…', local: { command: '/compact' } })
    expect(messageVM(MESSAGE_FIXTURE_INPUTS.local!, acts()).thinking).toBe('')
  })

  test('the buttons run their actions with the row\'s id (and the element for Rewind\'s card)', () => {
    const calls: string[] = []
    const vm = messageVM({ ...MESSAGE_FIXTURE_INPUTS.user!, id: 55 }, acts(calls))
    const el = document.createElement('button')
    vm.fork!.button.on.click!(new Event('click'), el)
    vm.rewind!.button.on.click!(new Event('click'), el)
    vm.root.on.contextmenu!(new MouseEvent('contextmenu'), el)
    messageVM({ ...MESSAGE_FIXTURE_INPUTS.toolsDone!, id: 56 }, acts(calls)).group!.head.on.click!(new Event('click'), el)
    messageVM(MESSAGE_FIXTURE_INPUTS.errorSignIn!, acts(calls)).error!.signIn!.button.on.click!(new Event('click'), el)
    expect(calls).toEqual(['fork 55', 'rewind 55 BUTTON', 'menu 55', 'toggle 56', 'signIn'])
  })
})

describe('view:message: rows keep their VM while their message is unchanged', () => {
  const log = (): ChatMessage[] => [
    msg({ id: 1, role: 'user', text: 'hello', messageId: 'u1' }),
    msg({ id: 2, role: 'assistant', text: 'Hi' }),
    tool(3),
    msg({ id: 4, role: 'notice', text: 'Compacted' }),
    msg({ id: 5, role: 'assistant', text: 'Working on it' }),
  ]

  test('a token on the streaming reply changes no row\'s VM, not even its own', () => {
    const messages = log()
    const memo = createRowMemo()
    const context = ctx({ streamingId: 5 })
    const before = rowItems(messages.map(asRow), context, acts(), memo)
    const grown = messages.map((m) => (m.id === 5 ? { ...m, text: `${m.text} and on` } : m))
    const after = rowItems(grown.map(asRow), context, acts(), memo)
    expect(after.map((i) => i.vm)).toEqual(before.map((i) => i.vm))
    after.forEach((item, i) => expect(item.vm).toBe(before[i]!.vm))
  })

  test('finishing the reply changes that row\'s VM and shares the rest of it; others are untouched', () => {
    const messages = log()
    const memo = createRowMemo()
    const before = rowItems(messages.map(asRow), ctx({ streamingId: 5 }), acts(), memo)
    const finished = messages.map((m) => (m.id === 5 ? { ...m, done: { outcome: 'success' as const, durationMs: 900 } } : m))
    const after = rowItems(finished.map(asRow), ctx(), acts(), memo)
    after.forEach((item, i) => {
      if (item.key === '5') expect(item.vm).not.toBe(before[i]!.vm)
      else expect(item.vm).toBe(before[i]!.vm)
    })
    const [was, now] = [before[4]!.vm, after[4]!.vm]
    expect(was.streaming).toBe(true)
    expect(now).toMatchObject({ streaming: false, footer: true, meta: '900 ms' })
    expect(now.content).toBe(was.content)
    expect(now.fork).toBe(was.fork)
  })

  test('unfolding a group changes that group only', () => {
    const rows: LogRow[] = [asRow(msg({ id: 1, role: 'user', text: 'go' })), { kind: 'tools', id: 7, tools: [tool(7), tool(8)] }]
    const memo = createRowMemo()
    const a = rowItems(rows, ctx(), acts(), memo)
    const b = rowItems(rows, ctx({ opened: new Set([7]) }), acts(), memo)
    expect(b[0]!.vm).toBe(a[0]!.vm)
    expect(b[1]!.vm).not.toBe(a[1]!.vm)
    expect(b[1]!.vm.open).toBe(true)
    expect(b[1]!.vm.group!.head).not.toBe(a[1]!.vm.group!.head) // aria-expanded changed
  })

  test('rows that are gone are forgotten', () => {
    const memo = createRowMemo()
    rowItems(log().map(asRow), ctx(), acts(), memo)
    expect(memo.size).toBe(5)
    rowItems(log().slice(0, 2).map((m, i) => asRow({ ...m, id: i + 1 })), ctx(), acts(), memo)
    expect(memo.size).toBe(2)
  })

  test('sameInput compares what a VM is built from, nested parts included', () => {
    const a = { ...MESSAGE_FIXTURE_INPUTS.user! }
    expect(sameInput(a, { ...a, fork: { ...a.fork! } })).toBe(true)
    expect(sameInput(a, { ...a, fork: { disabled: true } })).toBe(false)
    expect(sameInput(a, { ...a, rewind: null })).toBe(false)
  })
})

// ---- conformance, patches, ports ----------------------------------------------------------

describe('Tinkr\'s own skin conforms on every fixture, and patches through all of them', () => {
  for (const target of TARGETS) {
    const name = target.contract.target
    test(`${name}: each fixture draws, passes the structural checks and keeps its ports`, () => {
      const r = registry()
      const fixtures = [target.contract.example, ...(target.contract.fixtures ?? [])]
      expect(fixtures.length).toBeGreaterThan(3)
      for (const vm of fixtures) {
        const m = mount(r, name, vm)
        expect(m.host.check()).toEqual([])
        expect(m.host.fallback).toBeNull()
        expect(m.host.skin).toBe('default')
        for (const port of target.contract.ports ?? []) expect(m.box.querySelector(`[data-tk-port="${port}"] > span`)).not.toBeNull()
        m.dispose()
      }
    })

    test(`${name}: a patch through every fixture (and back) keeps conforming and keeps Vue's content in the ports`, () => {
      const r = registry()
      const fixtures = [target.contract.example, ...(target.contract.fixtures ?? [])]
      const m = mount(r, name, fixtures[0])
      const marks = new Map<string, Element>()
      for (const port of target.contract.ports ?? []) marks.set(port, m.box.querySelector(`[data-tk-port="${port}"] > span`)!)
      for (const vm of [...fixtures.slice(1), fixtures[0]]) {
        m.set(vm)
        expect(m.host.fallback).toBeNull()
        expect(m.host.check()).toEqual([])
        for (const [port, mark] of marks) expect(m.box.querySelector(`[data-tk-port="${port}"] > span`)).toBe(mark)
      }
      m.dispose()
    })
  }

  test('a fixture of every message kind exists', () => {
    const kinds = new Set([messageTarget.contract.example, ...(messageTarget.contract.fixtures ?? [])].map((vm: any) => vm.kind))
    expect([...kinds].sort()).toEqual([...MESSAGE_KINDS].sort())
  })

  test('the chat log has an empty chat, an opening chat, a project and a long conversation', () => {
    const states = [chatLogTarget.contract.example, ...(chatLogTarget.contract.fixtures ?? [])].map((vm: any) => `${vm.state}:${vm.count}`)
    expect(states).toEqual(expect.arrayContaining(['empty:0', 'opening:0', 'project:0', 'log:3', 'log:1200']))
  })
})

describe('Tinkr\'s own look, drawn from the templates', () => {
  test('a user row: article.msg.user with the parts and test ids of the Vue row', () => {
    const calls: string[] = []
    const r = registry()
    const m = mount(r, 'view:message', messageVM({ ...MESSAGE_FIXTURE_INPUTS.user!, id: 12 }, acts(calls)))
    const row = m.box.querySelector('article')!
    expect(row.className).toBe('msg user')
    expect(row.getAttribute('data-tk-part')).toBe('chat.message')
    expect(row.getAttribute('data-tk-role')).toBe('user')
    expect(row.getAttribute('data-tk-key')).toBe('12')
    expect(row.querySelector('[data-tk-part="chat.bubble"] > [data-tk-port="content"]')).not.toBeNull()
    expect(row.querySelector('.foot.actions [data-tk-port="copy"]')).not.toBeNull()
    expect(row.querySelector('button[data-testid="fork"]')!.getAttribute('aria-label')).toBe('Fork from here')
    expect(row.querySelector('button[data-testid="rewind"]')).not.toBeNull()
    // The row's buttons run through the delegated listener.
    ;(row.querySelector('button[data-testid="fork"]') as HTMLElement).click()
    ;(row.querySelector('button[data-testid="rewind"]') as HTMLElement).click()
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))
    expect(calls).toEqual(['fork 12', 'rewind 12 BUTTON', 'menu 12'])
    m.dispose()
  })

  test('an assistant row streams, then finishes with its line, and the port is the same element throughout', () => {
    const r = registry()
    const m = mount(r, 'view:message', messageVM(MESSAGE_FIXTURE_INPUTS.assistantStreaming!, acts()))
    const row = m.box.querySelector('article')!
    const body = m.ports.content!
    expect(row.className).toBe('msg assistant')
    expect(row.getAttribute('data-tk-state')).toBe('streaming')
    expect(row.querySelector('.foot')!.classList.contains('off')).toBe(true)
    m.set(messageVM({ ...MESSAGE_FIXTURE_INPUTS.assistantDone!, id: 4 }, acts()))
    expect(m.box.querySelector('article')).toBe(row)
    expect(row.hasAttribute('data-tk-state')).toBe(false)
    expect(row.getAttribute('data-outcome')).toBe('success')
    expect(row.querySelector('.foot')!.classList.contains('off')).toBe(false)
    expect(row.querySelector('.foot.meta > span')!.textContent).toBe('Opus 4.5 · 12 s · ~$0.0421 est.')
    expect(row.contains(body)).toBe(true)
    m.dispose()
  })

  test('a tool group: the head button folds it, running and error show on its dot', () => {
    const r = registry()
    const m = mount(r, 'view:message', messageVM(MESSAGE_FIXTURE_INPUTS.toolsRunning!, acts()))
    const row = m.box.querySelector('article')!
    expect(row.className).toBe('tool-group')
    expect(row.getAttribute('data-tk-part')).toBe('chat.toolGroup')
    expect(row.getAttribute('data-tk-state')).toBe('running')
    expect(row.querySelector('.group-head')!.getAttribute('aria-expanded')).toBe('false')
    expect(row.querySelector('.group-head')!.textContent).toContain('Edited 2 files')
    expect(row.querySelector('.status.running')).not.toBeNull()
    m.set(messageVM(MESSAGE_FIXTURE_INPUTS.toolsOpenError!, acts()))
    expect(row.querySelector('.group-head')!.getAttribute('aria-expanded')).toBe('true')
    expect(row.querySelector('.content.group-body')).not.toBeNull()
    expect(row.querySelector('.status.error')).not.toBeNull()
    m.dispose()
  })

  test('notices, errors with the sign-in button, and local commands', () => {
    const r = registry()
    const notice = mount(r, 'view:message', messageVM(MESSAGE_FIXTURE_INPUTS.notice!, acts()))
    expect(notice.box.querySelector('.meta[role="status"]')!.textContent).toBe('Compacted the chat: 38% of the context is free.')
    notice.dispose()
    const calls: string[] = []
    const error = mount(r, 'view:message', messageVM(MESSAGE_FIXTURE_INPUTS.errorSignIn!, acts(calls)))
    expect(error.box.querySelector('article')!.className).toBe('msg error')
    expect(error.box.querySelector('.error-box')!.textContent).toContain('Claude is signed out.')
    ;(error.box.querySelector('button[data-testid="sign-in-again"]') as HTMLElement).click()
    expect(calls).toEqual(['signIn'])
    error.dispose()
    const local = mount(r, 'view:message', messageVM(MESSAGE_FIXTURE_INPUTS.localPending!, acts()))
    expect(local.box.querySelector('.local[data-tk-part="chat.local"] .command')!.textContent).toBe('/compact')
    expect(local.box.querySelector('.local .meta')!.textContent).toBe('Thinking…')
    local.dispose()
  })

  test('the log: scroller, column and the welcome; the rows port is where Vue puts the list', () => {
    const r = registry()
    const m = mount(r, 'view:chatlog', chatLogVM(CHATLOG_FIXTURE_INPUTS.empty!))
    const scroller = m.box.querySelector('.scroller')!
    expect(scroller.getAttribute('data-tk-part')).toBe('chat.messages')
    expect(scroller.getAttribute('data-tk-key')).toBe('scroller')
    expect(scroller.querySelector('.column[data-tk-key="column"]')).not.toBeNull()
    expect(scroller.querySelector('.empty h1')!.textContent).toBe('What are we building?')
    expect(scroller.querySelector('.empty strong')!.textContent).toBe('tinkr')
    expect(scroller.querySelector('.column > [data-tk-port="rows"]')).not.toBeNull()
    m.set(chatLogVM(CHATLOG_FIXTURE_INPUTS.opening!))
    expect(scroller.querySelector('.thinking')!.textContent).toBe('Opening chat…')
    expect(scroller.querySelector('.empty')).toBeNull()
    m.set(chatLogVM(CHATLOG_FIXTURE_INPUTS.long!))
    expect(scroller.querySelector('.thinking')).toBeNull()
    expect(scroller.querySelector('.empty')).toBeNull()
    m.dispose()
  })

  test('the toolbar: Attach, the context ring, Stop\'s port and Send in Tinkr\'s order', () => {
    const calls: string[] = []
    const r = registry()
    const m = mount(r, 'view:composer', composerVM(COMPOSER_EXAMPLE_INPUT, composerActs(calls)))
    const row = m.box.querySelector('.row[data-tk-part="chat.toolbar"]')!
    expect(row.querySelector('.slot .controls > button[data-testid="attach"]')).not.toBeNull()
    expect(row.querySelector('.controls > [data-tk-port="controls"]')).not.toBeNull()
    expect(row.querySelector('.end > .context[data-testid="context-used"] > .ring')!.getAttribute('style')).toContain('--used: 42')
    const kids = [...row.querySelector('.end')!.children].map((e) => e.getAttribute('data-tk-port') ?? e.getAttribute('data-testid'))
    expect(kids).toEqual(['context-used', 'stop', 'send'])
    const send = row.querySelector('button[data-testid="send"]')!
    expect(send.getAttribute('type')).toBe('submit')
    ;(row.querySelector('button[data-testid="attach"]') as HTMLElement).click()
    expect(calls).toEqual(['attach'])
    // A reply starts, with something ready to queue: Stop's port stays where it was.
    const stop = m.ports.stop!
    m.set(composerVM({ ...COMPOSER_EXAMPLE_INPUT, busy: true }, composerActs([])))
    expect(row.querySelector('button[data-testid="send"]')).toBeNull()
    expect(row.querySelector('button[data-testid="queue-add"]')).not.toBeNull()
    expect(row.contains(stop)).toBe(true)
    m.dispose()
  })
})

// ---- the streaming row's budget (§5) ------------------------------------------------------

describe('the streaming row (200 calls, Tinkr\'s own skin, happy-dom)', () => {
  test('measured: a token, the VM changing, and the whole log\'s VMs; the numbers print for the report', () => {
    runMessageBench(50) // warm up
    const rows = runMessageBench(200)
    const by = (op: string) => rows.find((r) => r.op === op)!
    const mount = by('mount view:message row (default)')
    const token = by('patch streaming row, a token arrives (default)')
    const change = by('patch row, its VM changes (default)')
    const whole = by('row VMs for 500 messages, a token arrives')
    for (const r of [mount, token, change, whole]) expect(r.n).toBeGreaterThanOrEqual(50)
    expect(token.n).toBe(200)
    expect(token.budget).toBe(BUDGETS.patchStreamingRow)
    expect(document.body.children.length).toBe(0)
    if (process.env.SKIN_BENCH) console.log(`\n${benchTable(rows)}\n`)
    // happy-dom has no layout or style engine and the machine may be busy: only the §5 hard
    // line (3x the budget at p95) is asserted; the real numbers come from `__tinkrSkins.bench()`.
    expect(token.p95).toBeLessThanOrEqual(BUDGETS.patchStreamingRow * 3)
    expect(change.p95).toBeLessThanOrEqual(BUDGETS.patchStreamingRow * 3)
    expect(mount.p95).toBeLessThanOrEqual(BUDGETS.mountRow * 3)
  })
})

// ---- the log as Vue draws it: the frame, keyed rows in the rows port, streaming ------------

describe('the log through <SkinnedView>: one skinned row per message, in the rows port', () => {
  test('a token changes the row\'s content port and nothing in the skin; a new message adds one row and leaves the others', async () => {
    const vue = await import('vue')
    const { default: SkinnedView } = await import('../src/components/SkinnedView')
    const { skinRegistry } = await import('../src/kit/skin/registry')
    skinRegistry.timings.clear()

    const messages = vue.ref<ChatMessage[]>([
      msg({ id: 1, role: 'user', text: 'hello', messageId: 'u1' }),
      msg({ id: 2, role: 'assistant', text: 'Hi' }),
    ])
    const memo = createRowMemo()
    const context = ctx({ streamingId: 2 })
    const items = vue.computed(() => rowItems(messages.value.map(asRow), context, acts(), memo))
    const log = chatLogVM(CHATLOG_FIXTURE_INPUTS.short!)
    let renders = 0

    const view = mountVue(
      vue.defineComponent({
        render: () =>
          vue.h(SkinnedView, { target: 'view:chatlog', vm: log }, {
            default: ({ ports }: { ports: Record<string, HTMLElement> }) =>
              vue.h(vue.Teleport, { to: ports.rows }, items.value.map((item) =>
                vue.h(SkinnedView, { key: item.key, target: 'view:message', vm: item.vm }, {
                  default: ({ ports: row }: { ports: Record<string, HTMLElement> }) => {
                    renders++
                    const m = item.row.kind === 'message' ? item.row.message : null
                    return vue.h(vue.Teleport, { to: row.content }, [vue.h('p', { class: 'body' }, m?.text ?? '')])
                  },
                }),
              )),
          }),
      }),
    )
    await vue.nextTick()
    const rows = () => [...view.el.querySelectorAll('[data-tk-port="rows"] article')]
    const first = rows()
    expect(first.map((e) => e.getAttribute('data-tk-key'))).toEqual(['1', '2'])
    expect(first[0]!.className).toBe('msg user')
    expect(first[1]!.getAttribute('data-tk-state')).toBe('streaming')
    expect(first[1]!.querySelector('[data-tk-port="content"] > .body')!.textContent).toBe('Hi')
    expect(view.el.querySelector('.scroller > .column > [data-tk-port="rows"]')).not.toBeNull()

    const updatesBefore = skinRegistry.timings.stats().filter((t) => t.target === 'view:message' && t.kind === 'update').reduce((n, t) => n + t.count, 0)
    for (const token of [' there', ', how are', ' you?']) {
      messages.value = messages.value.map((m) => (m.id === 2 ? { ...m, text: m.text + token } : m))
      await vue.nextTick()
    }
    expect(rows()[1]).toBe(first[1]) // the same element
    expect(rows()[1]!.querySelector('.body')!.textContent).toBe('Hi there, how are you?')
    const updatesAfter = skinRegistry.timings.stats().filter((t) => t.target === 'view:message' && t.kind === 'update').reduce((n, t) => n + t.count, 0)
    expect(updatesAfter).toBe(updatesBefore) // not one skin patch for three tokens

    // The reply ends: its row's VM changes, its element stays, and the other row is untouched.
    messages.value = messages.value.map((m) => (m.id === 2 ? { ...m, done: { outcome: 'success' as const, durationMs: 1200 } } : m))
    ;(context as { streamingId: number | null }).streamingId = null
    messages.value = [...messages.value]
    await vue.nextTick()
    expect(rows()[1]).toBe(first[1])
    expect(rows()[1]!.hasAttribute('data-tk-state')).toBe(false)
    expect(rows()[1]!.querySelector('.foot.meta > span')!.textContent).toBe('1200 ms')

    // A new message: one row more, the existing ones are the same elements.
    messages.value = [...messages.value, msg({ id: 3, role: 'notice', text: 'Compacted' })]
    await vue.nextTick()
    const after = rows()
    expect(after.length).toBe(3)
    expect(after[0]).toBe(first[0])
    expect(after[1]).toBe(first[1])
    expect(after[2]!.querySelector('.meta[role="status"]')!.textContent).toBe('Compacted')
    expect(renders).toBeGreaterThan(0)
    view.unmount()
  })
})
