import { describe, expect, test } from 'bun:test'
import type { PluginAsk } from '../../shared/protocol'
import { Grants } from '../src/grants'
import { CHANGE_CHAT_TOOL, CHANGE_SCHEDULE_TOOL } from '../src/pluginTools'
import { gateTinkrTool, ToolApprovals, type ToolGate } from '../src/tinkrGate'

function gate(over: Partial<ToolGate> = {}, refusal = '') {
  const asked: PluginAsk[] = []
  const cards: { summary: string; once: boolean; askInAuto?: boolean }[] = []
  const it: ToolGate = {
    turnId: 't',
    who: 'Claude',
    askApp: async (ask) => (asked.push(ask), { text: refusal || 'Do the thing', isError: !!refusal }),
    askUser: async (card) => (cards.push({ summary: card.summary, once: card.appChange.once, askInAuto: card.appChange.askInAuto }), 'allowForChat'),
    approvals: new ToolApprovals(),
    grants: new Grants(),
    session: () => 's',
    planning: false,
    ...over,
  }
  return { it, asked, cards, schedule: (input: Record<string, unknown>) => gateTinkrTool(CHANGE_SCHEDULE_TOOL, input, it), chat: (input: Record<string, unknown>) => gateTinkrTool(CHANGE_CHAT_TOOL, input, it) }
}

const CREATE = { op: 'create', name: 'PRs', prompt: 'Check my PRs', repeat: { unit: 'days', every: 1, at: '8:00' } }

describe('change_schedule', () => {
  test('creating, editing and running are asked about every time, in every mode', async () => {
    for (const mode of [{}, { auto: true }, { bypass: true }]) {
      const g = gate(mode)
      for (const op of ['create', 'edit', 'run_now']) await g.schedule({ ...CREATE, op, schedule: 'PRs' })
      // "Allow for this chat" is never kept for them.
      expect(g.cards.map((c) => [c.once, c.askInAuto])).toEqual([[true, true], [true, true], [true, true]])
    }
  })

  test('the app checks it first and the user sees what it said', async () => {
    const g = gate()
    expect(await g.schedule(CREATE)).toEqual({ input: CREATE })
    expect(g.asked[0]).toMatchObject({ action: 'checkSchedule', op: 'create', name: 'PRs' })
    expect(g.cards[0]!.summary).toBe('Do the thing')
  })

  test('pausing, resuming and deleting can be allowed for the chat', async () => {
    const g = gate()
    await g.schedule({ op: 'pause', schedule: 'PRs' })
    await g.schedule({ op: 'delete', schedule: 'PRs' })
    expect(g.cards).toEqual([{ summary: 'Do the thing', once: false, askInAuto: undefined }])
  })

  test('a schedule the app refuses is never put to the user, and nothing changes while planning', async () => {
    const g = gate({}, 'There is no schedule "x".')
    expect(await g.schedule({ op: 'pause', schedule: 'x' })).toEqual({ refused: 'There is no schedule "x".' })
    expect(g.cards).toEqual([])
    const planning = gate({ planning: true })
    expect(await planning.schedule(CREATE)).toHaveProperty('refused')
    expect(planning.asked).toEqual([])
  })
})

describe('change_chat', () => {
  test('pinning is checked by the app, with the chat id passed as chatId, and can be allowed for the chat', async () => {
    const g = gate()
    expect(await g.chat({ op: 'pin', chat_id: 'abc' })).toEqual({ input: { op: 'pin', chat_id: 'abc' } })
    await g.chat({ op: 'unpin', chat_id: 'abc' })
    expect(g.asked[0]).toEqual({ action: 'checkChatChange', op: 'pin', chatId: 'abc' })
    expect(g.cards).toHaveLength(1)
  })

  test('moving to a folder is asked about every time, in auto mode too', async () => {
    const g = gate({ auto: true })
    await g.chat({ op: 'set_folder', value: '/work' })
    await g.chat({ op: 'set_folder', value: '/work' })
    expect(g.cards).toHaveLength(2)
  })

  test('auto mode pins without asking', async () => {
    const g = gate({ auto: true })
    await g.chat({ op: 'pin' })
    expect(g.cards).toEqual([])
  })
})
