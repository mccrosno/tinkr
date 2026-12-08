import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import type { AgentEvent, AgentProvider, ChatBranch, FileRewind, RewindFilesRequest, SendOptions } from '../src/agent/types'
import { rewindPlan, rewoundNote } from '../src/chat/rewind'
import { useChat } from '../src/stores/chat'
import { useEditor, type Tab } from '../src/stores/editor'
import { useRewind } from '../src/stores/rewind'

describe('what the rewind card offers', () => {
  const ctx = { folder: '/p', unsaved: [], inReview: [], otherChatsWorking: 0 }
  const preview = (files: FileRewind['files']): FileRewind => ({ canRewind: true, files })

  test('files Claude changed, named from the folder, with what changed since', () => {
    const plan = rewindPlan(preview([{ path: '/p/a.ts', state: 'claude' }, { path: '/p/src/b.ts', state: 'changed' }, { path: '/elsewhere/c.ts', state: 'unknown' }]), { ...ctx, inReview: ['/p/a.ts'] })
    expect(plan.files).toBe(true)
    expect(plan.blocked).toBeNull()
    expect(plan.overwrites).toBe(2)
    expect(plan.rows.map((r) => [r.label, r.changed, r.inReview])).toEqual([
      ['a.ts', null, true],
      ['src/b.ts', 'yes', false],
      ['/elsewhere/c.ts', 'unknown', false],
    ])
  })

  test('unsaved editor text in one of the files holds it back', () => {
    const plan = rewindPlan(preview([{ path: '/p/a.ts', state: 'claude' }]), { ...ctx, unsaved: ['/p/a.ts'] })
    expect(plan.blocked).toBe('Save or discard the unsaved changes in a.ts first.')
    expect(plan.rows[0]!.unsaved).toBe(true)
    // Unsaved text in a file the rewind doesn't touch doesn't matter.
    expect(rewindPlan(preview([{ path: '/p/a.ts', state: 'claude' }]), { ...ctx, unsaved: ['/p/z.ts'] }).blocked).toBeNull()
  })

  test('so does another chat working in the folder', () => {
    expect(rewindPlan(preview([{ path: '/p/a.ts', state: 'claude' }]), { ...ctx, otherChatsWorking: 2 }).blocked).toContain('2 other chats are working')
  })

  test('a message with no checkpoint: only the chat, with why', () => {
    const plan = rewindPlan({ canRewind: false, error: 'There is no record of the files for this message.', files: [] }, ctx)
    expect(plan).toMatchObject({ files: false, unavailable: 'There is no record of the files for this message.' })
  })

  test('the note afterwards says how many and where the copies are', () => {
    expect(rewoundNote({ canRewind: true, files: [{ path: '/p/a', state: 'claude' }, { path: '/p/b', state: 'changed' }], backupDir: '/c/rewound/x', skippedLinks: 1 })).toBe(
      'Put back 2 files as they were before that message. 1 file behind a link was left alone. Copies of the replaced files are in `/c/rewound/x`.',
    )
  })
})

/** Just enough of a provider for a Claude chat; anything else answers with nothing. */
function fakeAgent() {
  let listener: (e: AgentEvent) => void = () => {}
  let n = 0
  const state = {
    rewinds: [] as RewindFilesRequest[],
    branches: [] as string[],
    preview: { canRewind: true, files: [] } as FileRewind,
    real: null as FileRewind | null,
    branch: { sessionId: 's1', resumeAt: 'entry-1' } as ChatBranch,
  }
  const base = {
    id: 'fake',
    label: 'Fake',
    onEvent(l: (e: AgentEvent) => void) {
      listener = l
      return () => {}
    },
    emit: (e: AgentEvent) => listener(e),
    async connect() {
      listener({ type: 'connected' })
      listener({ type: 'status', cli: { state: 'ok', path: '/claude', version: '2.1.336' }, auth: { state: 'subscription', plan: 'Claude Pro' }, models: [] })
    },
    async send(_s: string | null, _t: string, _o?: SendOptions) {
      return `turn${++n}`
    },
    async listChats() {
      return []
    },
    async loadChat() {
      return { items: [] }
    },
    async branchChat(_s: string, messageId: string) {
      state.branches.push(messageId)
      return state.branch
    },
    async rewindFiles(r: RewindFilesRequest) {
      state.rewinds.push(r)
      return r.dryRun ? state.preview : (state.real ?? { canRewind: true, files: state.preview.files })
    },
  }
  const provider = new Proxy(base, { get: (t, k) => (k in t ? t[k as keyof typeof t] : k === 'then' ? undefined : async () => undefined) }) as unknown as AgentProvider & typeof base
  return { provider, state }
}

describe('rewinding a Claude chat with its files', () => {
  let chat: ReturnType<typeof useChat>
  let agent: ReturnType<typeof fakeAgent>
  let second: number

  beforeEach(async () => {
    setActivePinia(createPinia())
    chat = useChat()
    agent = fakeAgent()
    await chat.connect(agent.provider)
    for (const [i, text] of ['one', 'two'].entries()) {
      await chat.send(text)
      agent.provider.emit({ type: 'turnStarted', turnId: `turn${i + 1}`, sessionId: 's1', model: 'm' })
      agent.provider.emit({ type: 'turnFinished', turnId: `turn${i + 1}`, sessionId: 's1', outcome: 'success', durationMs: 1 })
    }
    second = chat.messages.filter((m) => m.role === 'user')[1]!.id
  })
  const users = () => chat.messages.filter((m) => m.role === 'user').map((m) => m.text)

  test('asks first (a dry run), then puts the files back as shown and rewinds the chat', async () => {
    agent.state.preview = { canRewind: true, files: [{ path: '/x/a.ts', state: 'claude' }, { path: '/x/b.ts', state: 'changed' }] }
    const rewind = useRewind()
    await rewind.start(second)
    expect(agent.state.rewinds).toMatchObject([{ sessionId: 's1', dryRun: true }])
    expect(rewind.plan?.rows).toHaveLength(2)
    expect(users()).toEqual(['one', 'two']) // nothing yet
    await rewind.chatAndFiles()
    expect(agent.state.rewinds[1]).toMatchObject({ dryRun: false, expect: agent.state.preview.files, messageId: agent.state.rewinds[0]!.messageId })
    expect(users()).toEqual(['one'])
    expect(chat.draft).toBe('two')
    expect(rewind.asking).toBeNull()
    expect(chat.messages.at(-1)?.text).toContain('Put back 2 files')
  })

  test('"Chat only" leaves the files alone', async () => {
    agent.state.preview = { canRewind: true, files: [{ path: '/x/a.ts', state: 'claude' }] }
    const rewind = useRewind()
    await rewind.start(second)
    await rewind.chatOnly()
    expect(agent.state.rewinds.map((r) => r.dryRun)).toEqual([true])
    expect(users()).toEqual(['one'])
  })

  test('if the files changed meanwhile, nothing happens and the card shows them as they are now', async () => {
    agent.state.preview = { canRewind: true, files: [{ path: '/x/a.ts', state: 'claude' }] }
    agent.state.real = { canRewind: false, error: 'The files changed since you looked.', files: [{ path: '/x/a.ts', state: 'changed' }] }
    const rewind = useRewind()
    await rewind.start(second)
    await rewind.chatAndFiles()
    expect(users()).toEqual(['one', 'two'])
    expect(rewind.asking?.error).toContain('changed since you looked')
    expect(rewind.plan?.rows[0]!.changed).toBe('yes')
  })

  test('unsaved editor text in one of the files holds it back', async () => {
    agent.state.preview = { canRewind: true, files: [{ path: '/x/a.ts', state: 'claude' }] }
    useEditor().tabs.push({ path: '/x/a.ts', name: 'a.ts', language: 'ts', text: 'mine', savedText: 'disk', conflict: false, unsupported: null, revision: 0 } as Tab)
    const rewind = useRewind()
    await rewind.start(second)
    expect(rewind.plan?.blocked).toContain('unsaved')
    await rewind.chatAndFiles()
    expect(agent.state.rewinds.map((r) => r.dryRun)).toEqual([true])
    expect(users()).toEqual(['one', 'two'])
  })

  test('with nothing to put back, or no checkpoint, only the chat goes back', async () => {
    const rewind = useRewind()
    await rewind.start(second) // the dry run found no files
    expect(rewind.asking).toBeNull()
    expect(users()).toEqual(['one'])

    agent.state.preview = { canRewind: false, error: 'no record', files: [] }
    const first = chat.messages.find((m) => m.role === 'user')!.id
    await rewind.start(first)
    expect(rewind.plan).toMatchObject({ files: false, unavailable: 'no record' })
    await rewind.chatAndFiles() // not offered: does nothing
    expect(agent.state.rewinds.every((r) => r.dryRun)).toBe(true)
  })

  test('a chat that can’t go back (compacted) leaves the files alone', async () => {
    agent.state.preview = { canRewind: true, files: [{ path: '/x/a.ts', state: 'claude' }] }
    agent.provider.branchChat = async () => {
      throw new Error('compacted')
    }
    const rewind = useRewind()
    await rewind.start(second)
    await rewind.chatAndFiles()
    expect(agent.state.rewinds.map((r) => r.dryRun)).toEqual([true])
    expect(chat.messages.at(-1)?.text).toContain('compacted')
  })
})
