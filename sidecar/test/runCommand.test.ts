import { describe, expect, test } from 'bun:test'
import type { PluginAsk } from '../../shared/protocol'
import { Grants } from '../src/grants'
import { RUN_COMMAND_TOOL } from '../src/pluginTools'
import { gateTinkrTool, ToolApprovals, type ToolGate } from '../src/tinkrGate'

function gate(over: Partial<ToolGate> = {}, refusal = '') {
  const asked: PluginAsk[] = []
  const cards: { summary: string; once: boolean }[] = []
  const it: ToolGate = {
    turnId: 't',
    who: 'Claude',
    askApp: async (ask) => (asked.push(ask), { text: refusal || 'ok', isError: !!refusal }),
    askUser: async (card) => (cards.push({ summary: card.summary, once: card.appChange.once }), 'allow'),
    approvals: new ToolApprovals(),
    grants: new Grants(),
    session: () => 's',
    planning: false,
    ...over,
  }
  return { it, asked, cards, run: () => gateTinkrTool(RUN_COMMAND_TOOL, { command: ' /compact ' }, it) }
}

describe('run_command', () => {
  test('the user is shown the exact command every time, in auto and bypass too', async () => {
    for (const mode of [{}, { auto: true }, { bypass: true }]) {
      const g = gate(mode)
      expect(await g.run()).toEqual({ input: { command: '/compact' } })
      await g.run()
      expect(g.cards).toEqual([{ summary: '/compact', once: true }, { summary: '/compact', once: true }])
    }
  })

  test('a command the app refuses is never put to the user', async () => {
    const g = gate({}, 'only for the user')
    expect(await g.run()).toEqual({ refused: 'only for the user' })
    expect(g.cards).toEqual([])
  })

  test('declining runs nothing, and nothing runs while planning', async () => {
    expect(await gate({ askUser: async () => 'deny' }).run()).toEqual({ refused: 'The user declined this in Tinkr.' })
    const planning = gate({ planning: true })
    expect(await planning.run()).toHaveProperty('refused')
    expect(planning.asked).toEqual([])
  })
})
