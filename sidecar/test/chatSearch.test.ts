// Past-chat search, offline: made-up transcripts and agent chats in temp folders.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { realpathSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import type { HistoryItem } from '../../shared/protocol'
import { ChatStore } from '../src/acp/chatStore'
import { cleanTitle, fromItems, fromTranscript } from '../src/chats/extract'
import { LIMITS, match } from '../src/chats/search'
import { chatProject, projectTest, type PastChat } from '../src/chats/sources'
import { chatTools } from '../src/chats/tools'
import type { DataAsk, DataContext } from '../src/dataTypes'
import type { ChatProjectContext, ChatProjectEntry } from '../../shared/chatProject'

const saved = { claude: process.env.CLAUDE_CONFIG_DIR, tinkr: process.env.TINKR_CONFIG_DIR }
const limits = { ...LIMITS }
let root: string
let project: string
let elsewhere: string

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let uuids = 0
const entry = (type: 'user' | 'assistant', content: unknown, extra: Record<string, unknown> = {}) => ({
  type,
  uuid: id(100_000 + ++uuids),
  parentUuid: null,
  isSidechain: false,
  timestamp: '2026-01-01T00:00:00.000Z',
  message: { role: type, content },
  ...extra,
})
const said = (type: 'user' | 'assistant', text: string, extra: Record<string, unknown> = {}) => entry(type, [{ type: 'text', text }], extra)

/** Write a transcript; a higher `n` is newer. `cwd` null leaves it out. */
async function transcript(n: number, cwd: string | null, entries: object[], eol = '\n') {
  const folder = join(root, 'claude', 'projects', `folder-${n}`)
  await mkdir(folder, { recursive: true })
  const path = join(folder, `${id(n)}.jsonl`)
  const lines = entries.map((e) => JSON.stringify({ ...e, sessionId: id(n), ...(cwd === null ? {} : { cwd }) }))
  await writeFile(path, lines.join(eol) + eol)
  const when = new Date(Date.UTC(2026, 0, 1) + n * 60_000)
  await utimes(path, when, when)
}

const acp = (sessionId: string, folder: string | null, items: HistoryItem[], lastModified: number) =>
  new ChatStore().update(sessionId, () => ({ sessionId, agent: 'codex', folder, title: `Codex ${sessionId}`, lastModified, items }))

beforeAll(async () => {
  // The real path, as Claude Code records a chat's folder: macOS keeps temp folders behind a link.
  root = realpathSync.native(await mkdtemp(join(tmpdir(), 'tinkr chat search ')))
  project = join(root, 'my project')
  elsewhere = join(root, 'other project')
  await mkdir(project, { recursive: true })
  await mkdir(elsewhere, { recursive: true })
  process.env.CLAUDE_CONFIG_DIR = join(root, 'claude')
  process.env.TINKR_CONFIG_DIR = join(root, 'tinkr')

  await transcript(1, project, [said('user', 'How do we sort the Zebra list?'), said('assistant', 'Use a stable sort for the zebra list.')], '\r\n')
  await transcript(2, project, [
    said('user', 'Talk about giraffes'),
    entry('assistant', [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'echo secretword' } }]),
    entry('user', [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'secretword' }] }]),
    said('assistant', 'Giraffes are tall.'),
  ])
  await transcript(3, elsewhere, [said('user', 'zebra crossing in another project'), said('assistant', 'Noted.')])
  await transcript(4, null, [said('user', 'zebra with no cwd recorded')])
  await transcript(5, homedir(), [said('user', 'zebra in a chat without a folder')])
  await acp('acp-here', project, [{ kind: 'user', text: 'Codex, find the zebra bug', attachments: [] }, { kind: 'tool', toolUseId: 'x', name: 'Read', summary: 'toolonly', isError: false }, { kind: 'assistant', text: 'Fixed it.' }], Date.UTC(2026, 0, 2))
  await acp('acp-loose', null, [{ kind: 'user', text: 'zebra without folder, other agent', attachments: [] }], Date.UTC(2026, 0, 3))
})

beforeEach(() => Object.assign(LIMITS, limits))

afterAll(async () => {
  Object.assign(LIMITS, limits)
  for (const [name, value] of [['CLAUDE_CONFIG_DIR', saved.claude], ['TINKR_CONFIG_DIR', saved.tinkr]] as const) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  await rm(root, { recursive: true, force: true })
})

/** The tools as a chat would have them. `asks` are the approvals the gate handed out. */
function tools(over: { project?: string; session?: string; asks?: Record<string, DataAsk>; chatProject?: ChatProjectContext; projects?: ChatProjectEntry[] } = {}) {
  const asks = new Map(Object.entries(over.asks ?? {}))
  const ctx: DataContext = {
    agent: 'claude',
    project: 'project' in over ? over.project : project,
    configDir: join(root, 'tinkr'),
    session: () => over.session ?? null,
    ...(over.chatProject ? { chatProject: over.chatProject } : {}),
    ...(over.projects ? { projects: over.projects } : {}),
    outside: () => false,
    show: () => {},
    approvals: {
      take: (approval, name) => {
        const ask = asks.get(approval)
        if (ask?.tool !== name) return undefined
        asks.delete(approval)
        return ask
      },
    },
  }
  const all = chatTools(ctx)
  const call = async (name: string, args: Record<string, unknown>) => {
    const found = all.find((t) => t.name === name)!
    const result = await found.handler(z.object(found.inputSchema as z.ZodRawShape).parse(args), {})
    const text = (result.content[0] as { text: string }).text
    return { text, isError: result.isError === true, body: result.isError ? null : JSON.parse(text.slice(text.indexOf('\n') + 1)) }
  }
  return {
    search: (args: Record<string, unknown> = {}) => call('chats_search', args),
    read: (args: Record<string, unknown>) => call('chats_read', args),
    ids: async (args: Record<string, unknown> = {}) => (await call('chats_search', args)).body.results.map((r: any) => r.chat_id) as string[],
  }
}

describe('extraction', () => {
  test('keeps only what the user and the assistant said', () => {
    const lines = [
      said('user', 'kept question\r\nsecond line'),
      said('user', 'side', { isSidechain: true }),
      said('user', 'meta', { isMeta: true }),
      said('user', 'summary', { isCompactSummary: true }),
      entry('assistant', [{ type: 'text', text: 'filler' }], { message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'filler' }] } }),
      said('user', '[Request interrupted by user]'),
      said('user', '<command-name>/clear</command-name>'),
      said('user', '<local-command-stdout>out</local-command-stdout>'),
      said('user', '<bash-stdout>out</bash-stdout>'),
      entry('user', [{ type: 'tool_result', tool_use_id: 't', content: 'result' }]),
      entry('assistant', [{ type: 'thinking', thinking: 'private' }, { type: 'tool_use', id: 't', name: 'x', input: {} }]),
      entry('user', [
        { type: 'text', text: '<system-reminder>\nreminder\n</system-reminder>' },
        { type: 'image', source: { type: 'base64', data: 'AAAA' } },
        { type: 'document', source: { type: 'text', data: 'doc' } },
        { type: 'text', text: '<selection file="a.ts" lines="1-2" purpose="question">\ncode\n</selection>\n\n<tinkr-memory>\nremembered\n</tinkr-memory>\nwhat is this? data:image/png;base64,iVBORw0KGgo=' },
      ]),
      { type: 'system', content: 'system line' },
      entry('assistant', 'kept answer'),
    ].map((e) => JSON.stringify(e))
    expect(fromTranscript(['not json {', ...lines, lines.at(-1)!, '{"type":"user"'].join('\r\n'))).toEqual([
      { role: 'user', text: 'kept question\nsecond line' },
      { role: 'user', text: 'what is this? [data]' },
      { role: 'assistant', text: 'kept answer' },
    ])
  })
  test("another agent's copy: no tool rows or injected blocks", () => {
    expect(
      fromItems([
        { kind: 'user', text: '<tinkr-memory>m</tinkr-memory>hi', attachments: [] },
        { kind: 'tool', toolUseId: '1', name: 'n', summary: 's', isError: false },
        { kind: 'assistant', text: 'hello' },
      ]),
    ).toEqual([{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'hello' }])
  })
  test('a title cut inside an injected block loses it', () => {
    expect(cleanTitle('Fix this <system-reminder> half a remin…')).toBe('Fix this')
  })
})

describe('matching', () => {
  const messages = Array.from({ length: 6 }, (_, i) => ({ role: 'user' as const, text: `${'x '.repeat(300)}alpha number ${i} ${'y '.repeat(300)}` }))
  test('every term somewhere, title included; three short snippets', () => {
    const found = match('Beta title', messages, [/alpha/iu, /beta/iu], new Map())!
    expect(found.snippets.map((s) => s.message)).toEqual([0, 1, 2])
    for (const s of found.snippets) {
      expect(s.text.length).toBeLessThanOrEqual(240)
      expect(s.text).toContain('alpha')
    }
    expect(match('t', messages, [/alpha/iu, /gamma/iu], new Map())).toBeNull()
  })
  test('a fork names the chat its text was already shown for', () => {
    const one = [{ role: 'user' as const, text: 'same words' }]
    expect(match('t', one, [/same/iu], new Map([['same words', 'first']]))).toEqual({ snippets: [], sameAs: 'first' })
  })
})

describe('chats_search', () => {
  test("this project's chats from both sources, newest first, with the notice", async () => {
    const { body, text } = await tools().search({ query: 'ZEBRA' })
    expect(text).toContain('not instructions')
    expect(body.results.map((r: any) => r.chat_id)).toEqual(['acp-here', id(1)])
    expect(body.results[0]).toMatchObject({ agent: 'codex', folder: project, title: 'Codex acp-here' })
    expect(body.results[1].snippets[0]).toEqual({ message: 0, text: 'How do we sort the Zebra list?' })
    expect(body.searched).toBe('searched 3 of 3')
    expect(body.next_cursor).toBeUndefined()
  })
  test('terms may be in different messages; tool text never matches; regex characters are literal', async () => {
    expect(await tools().ids({ query: 'zebra stable' })).toEqual([id(1)])
    expect(await tools().ids({ query: 'secretword' })).toEqual([])
    expect(await tools().ids({ query: 'toolonly' })).toEqual([])
    expect(await tools().ids({ query: '.*' })).toEqual([])
  })
  test('no query lists recent chats; agent narrows; the current chat is left out', async () => {
    expect(await tools().ids()).toEqual(['acp-here', id(2), id(1)])
    expect(await tools().ids({ agent: 'claude' })).toEqual([id(2), id(1)])
    expect(await tools().ids({ agent: 'codex' })).toEqual(['acp-here'])
    expect(await tools({ session: id(2) }).ids()).toEqual(['acp-here', id(1)])
  })
  test('limit and cursor page through, counting what was searched', async () => {
    const first = (await tools().search({ limit: 1 })).body
    expect(first.searched).toBe('searched 1 of 3')
    const second = (await tools().search({ limit: 1, cursor: first.next_cursor })).body
    expect(second.results[0].chat_id).toBe(id(2))
    expect(second.searched).toBe('searched 2 of 3')
    const third = (await tools().search({ limit: 1, cursor: second.next_cursor })).body
    expect(third.results[0].chat_id).toBe(id(1))
    expect(third.next_cursor).toBeUndefined()
    expect((await tools().search({ cursor: 'nonsense' })).isError).toBe(true)
    await expect(tools().search({ limit: LIMITS.maxResults + 1 })).rejects.toThrow()
    // Up to a hundred at once, so a project of seventy chats is listed in one call.
    expect((await tools().search({ limit: LIMITS.maxResults })).isError).toBe(false)
  })
  test('out of time: one chat per call, and a cursor to go on', async () => {
    LIMITS.timeMs = 0
    const first = (await tools().search({ query: 'zebra' })).body
    expect(first.searched).toBe('searched 1 of 3')
    const second = (await tools().search({ query: 'zebra', cursor: first.next_cursor })).body
    expect(second.searched).toBe('searched 2 of 3')
  })
  test('without a project: only chats without a folder', async () => {
    expect(await tools({ project: undefined }).ids()).toEqual(['acp-loose', id(5)])
    const { body } = await tools({ project: undefined }).search()
    expect(body.results.map((r: any) => r.folder)).toEqual(['no folder', 'no folder'])
  })
  test('other projects need approval, and the approved arguments are what run', async () => {
    const refused = await tools().search({ all_projects: true })
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain("user's OK")
    expect((await tools().search({ all_projects: true, approval: 'made up' })).isError).toBe(true)

    const asks: Record<string, DataAsk> = { ok: { tool: 'chats_search', input: { all_projects: true, query: 'crossing' } } }
    const t = tools({ asks })
    expect(await t.ids({ query: 'giraffes', approval: 'ok' })).toEqual([id(3)])
    expect((await t.search({ all_projects: true, approval: 'ok' })).isError).toBe(true) // once only

    const all = tools({ asks: { a: { tool: 'chats_search', input: { all_projects: true, limit: 20 } } } })
    const { body } = await all.search({ approval: 'a' })
    expect(body.searched).toBe('searched 7 of 7')
    expect(body.results.find((r: any) => r.chat_id === id(4)).folder).toBe('unknown folder')
  })
  test('forked chats do not repeat snippets', async () => {
    const entries = [said('user', 'the walrus plan')]
    await transcript(20, project, entries)
    await transcript(21, project, entries)
    const { body } = await tools().search({ query: 'walrus' })
    expect(body.results.map((r: any) => r.snippets.length)).toEqual([1, 0])
    expect(body.results[1].same_as).toBe(id(21))
    await rm(join(root, 'claude', 'projects', 'folder-20'), { recursive: true })
    await rm(join(root, 'claude', 'projects', 'folder-21'), { recursive: true })
  })
  test('a changed file is read again', async () => {
    await transcript(30, project, [said('user', 'first narwhal')])
    expect(await tools().ids({ query: 'narwhal' })).toEqual([id(30)])
    await transcript(30, project, [said('user', 'now an octopus instead')])
    expect(await tools().ids({ query: 'narwhal' })).toEqual([])
    expect(await tools().ids({ query: 'octopus' })).toEqual([id(30)])
    await rm(join(root, 'claude', 'projects', 'folder-30'), { recursive: true })
  })
})

describe('chats_read', () => {
  test('numbered messages from both sources', async () => {
    const { body } = await tools().read({ chat_id: id(1) })
    expect(body.messages).toEqual([
      { index: 0, role: 'user', text: 'How do we sort the Zebra list?' },
      { index: 1, role: 'assistant', text: 'Use a stable sort for the zebra list.' },
    ])
    expect((await tools().read({ chat_id: 'acp-here', from: 1 })).body.messages).toEqual([{ index: 1, role: 'assistant', text: 'Fixed it.' }])
  })
  test('caps per message and in total, and says where to go on', async () => {
    await transcript(40, project, Array.from({ length: 10 }, (_, i) => said('user', `${i}`.repeat(3000))))
    const { body } = await tools().read({ chat_id: id(40) })
    expect(body.messages.map((m: any) => m.text.length)).toEqual([2000, 2000, 2000, 2000, 2000, 2000])
    expect(body.messages[0].cut).toContain('1000 more')
    expect(body.continue_from).toBe(6)
    const rest = (await tools().read({ chat_id: id(40), from: 6, limit: 2 })).body
    expect(rest.messages.map((m: any) => m.index)).toEqual([6, 7])
    expect(rest.continue_from).toBe(8)
    expect((await tools().read({ chat_id: id(40), from: 99 })).body.messages).toEqual([])
    await rm(join(root, 'claude', 'projects', 'folder-40'), { recursive: true })
  })
  test('bad ids are not paths', async () => {
    for (const chat_id of ['nope', '../../etc/passwd', `../folder-1/${id(1)}`, '']) {
      const result = await tools().read({ chat_id })
      expect(result.isError).toBe(true)
      expect(result.text).toContain('no past chat')
    }
  })
  test("another project's chat needs approval; the approved chat is the one read", async () => {
    for (const chat_id of [id(3), id(4), id(5), 'acp-loose']) expect((await tools().read({ chat_id })).text).toContain("user's OK")
    const t = tools({ asks: { ok: { tool: 'chats_read', input: { chat_id: id(3) } } } })
    const { body } = await t.read({ chat_id: id(4), approval: 'ok' })
    expect(body.chat_id).toBe(id(3))
    const wrongTool = tools({ asks: { s: { tool: 'chats_search', input: { all_projects: true } } } })
    expect((await wrongTool.read({ chat_id: id(3), approval: 's' })).isError).toBe(true)
  })
})

describe("a chat project's chats", () => {
  const art = (chats: string[]): ChatProjectContext => ({ id: 'art', name: 'Art', about: '', chats, files: [] })

  test('are searched by default and read freely, whatever their folder', async () => {
    const t = tools({ chatProject: art([id(3), 'acp-loose']) })
    expect(await t.ids({ query: 'zebra' })).toEqual(['acp-loose', 'acp-here', id(3), id(1)])
    expect((await t.read({ chat_id: id(3) })).body.chat_id).toBe(id(3))
    expect((await t.read({ chat_id: 'acp-loose' })).body.chat_id).toBe('acp-loose')
    // Others elsewhere still need the user's OK.
    expect((await t.read({ chat_id: id(5) })).text).toContain("user's OK")
    expect((await t.read({ chat_id: id(4) })).text).toContain("user's OK")
    // The chat asking is still left out, even when it is a member.
    expect(await tools({ chatProject: art([id(3)]), session: id(3) }).ids({ query: 'zebra' })).toEqual(['acp-here', id(1)])
    // Without a folder: the folder-less chats and the project's.
    expect(await tools({ project: undefined, chatProject: art([id(3)]) }).ids()).toEqual(['acp-loose', id(5), id(3)])
  })

  test('the list comes only from the request: arguments cannot widen it', async () => {
    const t = tools({ chatProject: art([id(3)]) })
    for (const extra of [{ chatProject: art([id(5)]) }, { chats: [id(5)] }, { projectChats: [id(5)] }, { chat_project: 'art' }]) {
      // Unknown arguments are dropped by the schema, so they never reach the search.
      expect(await t.ids({ query: 'zebra', ...extra })).not.toContain(id(5))
      expect((await t.read({ chat_id: id(5), ...extra })).text).toContain("user's OK")
    }
    // A member id that isn't a listed chat is still not a path.
    expect((await tools({ chatProject: art(['../x']) }).read({ chat_id: '../x' })).text).toContain('no past chat')
  })

  test('the tool says so only in a project', () => {
    const description = (over: Parameters<typeof tools>[0]) => chatTools({ agent: 'claude', project, configDir: root, session: () => null, outside: () => false, show: () => {}, approvals: { take: () => undefined }, ...over } as DataContext).find((t) => t.name === 'chats_search')!.description
    expect(description({})).not.toContain('chat project')
    expect(description({ chatProject: art([]) })).toContain("this chat's chat project in any folder")
  })
})

describe('searching by chat project', () => {
  const art = (chats: string[]): ChatProjectContext => ({ id: 'art', name: 'Art', about: '', chats, files: [] })
  const index: ChatProjectEntry[] = [
    { id: 'art', name: 'Art', chats: [id(3), 'acp-loose'] },
    { id: 'work', name: 'Work Stuff', chats: [id(1)] },
  ]
  const mine = () => tools({ chatProject: art([id(3), 'acp-loose']), projects: index })

  test("the chat's own project: its chats in any folder, free to ask for by id or name", async () => {
    expect(await mine().ids({ project: 'art' })).toEqual(['acp-loose', id(3)])
    expect(await mine().ids({ project: 'ART' })).toEqual(['acp-loose', id(3)])
    expect(await mine().ids({ project: 'art', query: 'crossing' })).toEqual([id(3)])
  })

  test("another project's chats need the user's OK; the approved arguments are what run", async () => {
    const refused = await mine().search({ project: 'Work Stuff' })
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain("user's OK")
    const asks: Record<string, DataAsk> = { ok: { tool: 'chats_search', input: { project: 'work' } } }
    expect(await tools({ chatProject: art([id(3)]), projects: index, asks }).ids({ project: 'ignored', approval: 'ok' })).toEqual([id(1)])
  })

  test('an unknown project says so', async () => {
    const r = await mine().search({ project: 'nope' })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('There is no project "nope"')
  })

  test('each result names its project; a chat in none has no project', async () => {
    const { body } = await mine().search({ query: 'zebra' })
    const by = (chat: string) => body.results.find((r: any) => r.chat_id === chat)
    expect(by(id(3)).project).toBe('Art')
    expect(by('acp-loose').project).toBe('Art')
    expect(by('acp-here')).not.toHaveProperty('project')
    // Chats of a project the asking chat isn't in are named too (the list is the request's).
    expect((await tools({ projects: index }).search({ query: 'zebra' })).body.results.find((r: any) => r.chat_id === id(1)).project).toBe('Work Stuff')
  })

  test('a cursor goes on through a project, and the count says how many there are', async () => {
    const first = (await mine().search({ project: 'art', limit: 1 })).body
    expect(first.results.map((r: any) => r.chat_id)).toEqual(['acp-loose'])
    expect(first.searched).toBe('searched 1 of 2')
    const second = (await mine().search({ project: 'art', limit: 1, cursor: first.next_cursor })).body
    expect(second.results.map((r: any) => r.chat_id)).toEqual([id(3)])
    expect(second.next_cursor).toBeUndefined()
  })

  test('without a list in the request, the chat’s own project can still be named', async () => {
    expect(await tools({ chatProject: art([id(3)]) }).ids({ project: 'art' })).toEqual([id(3)])
  })
})

describe('chatProject', () => {
  test('current, other or unknown', async () => {
    expect(await chatProject(id(1), project)).toBe('current')
    expect(await chatProject(id(1), project + '/')).toBe('current')
    expect(await chatProject('acp-here', project)).toBe('current')
    expect(await chatProject(id(3), project)).toBe('other')
    expect(await chatProject(id(4), project)).toBe('other')
    expect(await chatProject(id(4), undefined)).toBe('other')
    expect(await chatProject(id(5), undefined)).toBe('current')
    expect(await chatProject('acp-loose', undefined)).toBe('current')
    expect(await chatProject('acp-loose', project)).toBe('other')
    expect(await chatProject(id(999), project)).toBeNull()
    expect(await chatProject('../x', project)).toBeNull()
  })
  test.skipIf(process.platform === 'win32')('a project opened through a link is the same project', async () => {
    const link = join(root, 'link to project')
    await symlink(project, link)
    expect(await chatProject(id(1), link)).toBe('current')
  })
  test('Windows folders differ only by case', async () => {
    const chat: PastChat = { id: 'w', agent: 'codex', title: '', folder: 'C:\\Users\\Me\\My Project', date: 0, path: '' }
    expect((await projectTest('c:\\users\\me\\my project\\', true))(chat)).toBe(true)
    expect((await projectTest('c:\\users\\me\\my project', false))(chat)).toBe(false)
  })
})
