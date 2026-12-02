// Messages sent into a running turn, and edits outside the project. Nothing here starts
// Claude; the CLI's messages are cut down from what the real one sent (see SPEC.md
// "Steering notes").

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import type { CanUseTool, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { SidecarEvent, SteerState } from '../../shared/protocol'
import { Agent } from '../src/agent'
import { InputStream } from '../src/inputStream'
import { Steering } from '../src/steering'
import { isSensitivePath, outsideEdit } from '../src/tools'
import { TurnEnd } from '../src/turnEnd'

const as = (m: unknown) => m as SDKMessage
const init = (capabilities: string[]) => as({ type: 'system', subtype: 'init', capabilities })
const lifecycle = (command_uuid: string, state: string) => as({ type: 'command_lifecycle', command_uuid, state })
const idle = as({ type: 'system', subtype: 'session_state_changed', state: 'idle' })
const result = as({ type: 'result', subtype: 'success', is_error: false, result: '', total_cost_usd: 0 })

function steering(capabilities = ['msg_lifecycle_v1']) {
  const end = new TurnEnd()
  const input = new InputStream<SDKUserMessage>()
  const reports: [string, SteerState][] = []
  const s = new Steering(input, end, (id, state) => reports.push([id, state]))
  const cancelled: string[] = []
  s.attach({ cancelAsyncMessage: async (id: string) => (cancelled.push(id), true) })
  s.take(init(capabilities))
  return { s, end, input, reports, cancelled }
}
const text = (t: string) => [{ type: 'text' as const, text: t }]

describe('steering a turn', () => {
  test('a message pushed as the turn ends keeps it open until the CLI has started on it', () => {
    const { s, end, reports } = steering()
    end.take(as({ type: 'system', subtype: 'session_state_changed', state: 'running' }))
    expect(end.take(result)).toBe(false)
    s.send('m1', text('and this'))
    // The CLI says it is idle before it gets to the new message.
    expect(end.take(idle)).toBe(false)
    s.take(lifecycle('m1', 'queued'))
    s.take(lifecycle('m1', 'started'))
    s.take(lifecycle('m1', 'completed'))
    expect(reports).toEqual([['m1', 'taken']])
    expect(end.take(idle)).toBe(true)
  })

  test('the message reaches the input stream with its id', async () => {
    const { s, input } = steering()
    s.send('m1', text('hello'))
    input.end()
    const sent: SDKUserMessage[] = []
    for await (const m of input.read()) sent.push(m)
    expect(sent.map((m) => String(m.uuid))).toEqual(['m1'])
  })

  test('is refused by a CLI that would not say what became of it', () => {
    const { s, reports } = steering([])
    s.send('m1', text('x'))
    expect(reports).toEqual([['m1', 'returned']])
  })

  test('the CLI says "cancelled" before it answers a withdrawal', async () => {
    const { s, reports } = steering()
    s.attach({ cancelAsyncMessage: async (id: string) => (s.take(lifecycle(id, 'cancelled')), true) })
    s.send('m1', text('a'))
    await s.withdraw('m1')
    expect(reports).toEqual([['m1', 'withdrawn']])
  })

  test('taken back, or left over when the turn closes', async () => {
    const { s, reports, cancelled } = steering()
    s.send('m1', text('a'))
    s.send('m2', text('b'))
    await s.withdraw('m1')
    await s.withdraw('unknown')
    expect(cancelled).toEqual(['m1'])
    s.close()
    s.send('m3', text('c'))
    expect(reports).toEqual([['m1', 'withdrawn'], ['m2', 'returned'], ['m3', 'returned']])
  })
})

describe('edits outside the project', () => {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'tinkr-outside-')))
  const project = join(base, 'project')
  const other = join(base, 'other')
  mkdirSync(project)
  mkdirSync(join(other, 'deep'), { recursive: true })
  afterAll(() => rmSync(base, { recursive: true, force: true }))

  test("dot folders, shell profiles and Tinkr's config are sensitive", () => {
    expect(isSensitivePath(join(base, '.claude', 'settings.json'))).toBe(true)
    expect(isSensitivePath(join(base, '.bashrc'))).toBe(true)
    expect(isSensitivePath(join(base, 'Documents', 'PowerShell', 'profile.ps1'))).toBe(true)
    expect(isSensitivePath(join(base, 'tinkr', 'layouts.json'), join(base, 'tinkr', 'plugins'))).toBe(true)
  })

  test('no folder is offered for a sensitive file, or one too wide to allow', async () => {
    expect((await outsideEdit(join(homedir(), 'notes.txt')))?.folder).toBeNull()
    expect((await outsideEdit(join(parse(base).root, 'notes.txt')))?.folder).toBeNull()
  })

  test('"allow this folder" covers it and below, in this chat, and not sensitive files in it', async () => {
    const events: SidecarEvent[] = []
    const agent = new Agent(() => '/claude', (e) => events.push(e))
    const options = agent.turnOptions('t1', '/claude', project, undefined, () => 's1', 'auto')
    const ask = (...parts: string[]) =>
      (options.canUseTool as CanUseTool)('Write', { file_path: join(...parts), content: 'x' }, { signal: new AbortController().signal, toolUseID: 'u' } as never)
    const requests = () => events.filter((e) => e.type === 'permissionRequest')
    const answerNext = async (answer: 'allow' | 'allowForChat' | 'deny', pending: Promise<unknown>, n: number) => {
      while (requests().length < n) await new Promise((r) => setTimeout(r, 5))
      agent.respond(requests()[n - 1].requestId, answer)
      return pending
    }
    // The temp folder is under AppData, which has no dot folders on Windows or macOS.
    expect(await answerNext('allowForChat', ask(other, 'a.txt'), 1)).toMatchObject({ behavior: 'allow' })
    expect(requests()[0].outsideEdit).toEqual({ path: join(other, 'a.txt'), folder: other })
    expect(await ask(other, 'deep', 'b.txt')).toMatchObject({ behavior: 'allow' })
    expect(requests()).toHaveLength(1)
    expect(await answerNext('deny', ask(other, '.env'), 2)).toMatchObject({ behavior: 'deny' })
    expect(requests()[1].outsideEdit?.folder).toBeNull()
    expect(await answerNext('deny', ask(base, 'c.txt'), 3)).toMatchObject({ behavior: 'deny' })
  })
})
