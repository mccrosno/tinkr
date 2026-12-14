import { describe, expect, test } from 'bun:test'
import type { PluginAsk } from '../../shared/protocol'
import { Grants } from '../src/grants'
import { CHANGE_PROJECT_TOOL } from '../src/pluginTools'
import { gateTinkrTool, ToolApprovals, type ToolGate } from '../src/tinkrGate'

function gate(over: Partial<ToolGate> = {}, refusal = '') {
  const asked: PluginAsk[] = []
  const cards: { summary: string; once: boolean; askInAuto?: boolean }[] = []
  const it: ToolGate = {
    turnId: 't',
    who: 'Claude',
    askApp: async (ask) => (asked.push(ask), { text: refusal || 'Replace the About of "Atlas" with:\n\nA game.', isError: !!refusal }),
    askUser: async (card) => (cards.push({ summary: card.summary, once: card.appChange.once, askInAuto: card.appChange.askInAuto }), 'allowForChat'),
    approvals: new ToolApprovals(),
    grants: new Grants(),
    session: () => 's',
    planning: false,
    ...over,
  }
  return { it, asked, cards, run: (input: Record<string, unknown>) => gateTinkrTool(CHANGE_PROJECT_TOOL, input, it) }
}

const ABOUT = { op: 'set_about', project: 'atlas', text: 'A game.' }

describe('change_project', () => {
  test('the app checks it first, and the user sees what it would do', async () => {
    const g = gate()
    expect(await g.run(ABOUT)).toEqual({ input: ABOUT })
    expect(g.asked).toEqual([{ action: 'checkProject', op: 'set_about', project: 'atlas', text: 'A game.', chatId: undefined }])
    expect(g.cards).toEqual([{ summary: 'Replace the About of "Atlas" with:\n\nA game.', once: false, askInAuto: undefined }])
  })

  test('changing the About can be allowed for the chat, as renaming can', async () => {
    const g = gate()
    await g.run(ABOUT)
    await g.run({ ...ABOUT, text: 'More.' })
    expect(g.cards).toHaveLength(1)
  })

  test('in auto mode an About change goes through, but the risky ones are still asked about', async () => {
    const g = gate({ auto: true })
    await g.run(ABOUT)
    expect(g.cards).toEqual([])
    for (const risky of [{ op: 'delete', project: 'p' }, { op: 'add_folder', project: 'p', folder: '/code/x' }, { op: 'add_file', project: 'p', path: '/code/x.txt' }, { op: 'move_chat', project: 'p', chat_id: 'c' }]) {
      await g.run(risky)
    }
    expect(g.cards.map((c) => [c.once, c.askInAuto])).toEqual([[true, true], [true, true], [true, true], [true, true]])
  })

  test('the risky ones are asked about in bypass too, and "allow for this chat" is never kept', async () => {
    const g = gate({ bypass: true })
    await g.run(ABOUT)
    expect(g.cards).toEqual([])
    await g.run({ op: 'move_chat', project: 'p', chat_id: 'c' })
    await g.run({ op: 'move_chat', project: 'p', chat_id: 'c' })
    expect(g.cards).toHaveLength(2)
  })

  test('renaming a file passes new_name on as newName, and can be allowed for the chat', async () => {
    const g = gate()
    const input = { op: 'rename_file', project: 'atlas', file: 'spec.md', new_name: 'design.md' }
    expect(await g.run(input)).toEqual({ input })
    expect(g.asked[0]).toMatchObject({ action: 'checkProject', op: 'rename_file', file: 'spec.md', newName: 'design.md' })
    expect(g.asked[0]).not.toHaveProperty('new_name')
    await g.run({ ...input, new_name: 'plan.md' })
    expect(g.cards).toHaveLength(1)
  })

  test('several files are one question, checked whole', async () => {
    const g = gate({ bypass: true })
    const input = { op: 'add_file', project: 'p', paths: ['/code/a.png', '/code/b.png'] }
    expect(await g.run(input)).toEqual({ input })
    expect(g.asked[0]).toMatchObject({ action: 'checkProject', paths: input.paths })
    expect(g.cards.map((c) => [c.once, c.askInAuto])).toEqual([[true, true]])
  })

  test('a change the app refuses is never put to the user, and the chat id is passed as chatId', async () => {
    const g = gate({}, 'There is no project "x".')
    expect(await g.run({ op: 'move_chat', project: 'x', chat_id: 'c' })).toEqual({ refused: 'There is no project "x".' })
    expect(g.asked[0]).toMatchObject({ action: 'checkProject', chatId: 'c' })
    expect(g.cards).toEqual([])
  })

  test('declining changes nothing, and nothing changes while planning', async () => {
    expect(await gate({ askUser: async () => 'deny' }).run(ABOUT)).toEqual({ refused: 'The user declined this in Tinkr.' })
    const planning = gate({ planning: true })
    expect(await planning.run(ABOUT)).toHaveProperty('refused')
    expect(planning.asked).toEqual([])
  })
})
