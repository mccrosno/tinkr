// The "next" block: reading its choices, and when its buttons may be pressed.

import { describe, expect, test } from 'bun:test'
import { isLastReply, onlyWaiting } from '../src/chat/blocks/next'
import { parseNextBlock } from '../src/chat/blocks/parse'

describe('parseNextBlock', () => {
  test('a choice is what is sent; the note after the bar is only shown', () => {
    expect(parseNextBlock('> Done.\n> Tests pass.\nCommit it. | Pushes too | later\nShow me the diff.')).toEqual({
      summary: 'Done.\nTests pass.',
      several: false,
      options: [
        { text: 'Commit it.', note: 'Pushes too | later' },
        { text: 'Show me the diff.', note: '' },
      ],
      extras: [],
    })
  })

  test('+ lines are extras, kept apart from the choices', () => {
    const block = parseNextBlock('Long arms\nShort arms\n+ Make the hands bigger')
    expect(block.options.map((o) => o.text)).toEqual(['Long arms', 'Short arms'])
    expect(block.extras.map((o) => o.text)).toEqual(['Make the hands bigger'])
  })

  test('[ ] choices can be combined', () => {
    const block = parseNextBlock('[ ] Fix the path\n[ ] Fix the crash')
    expect(block.several).toBe(true)
    expect(block.options.map((o) => o.text)).toEqual(['Fix the path', 'Fix the crash'])
  })

  test('stray quotation marks are dropped; apostrophes stay', () => {
    expect(parseNextBlock('"Build it\nI\'ll review').options.map((o) => o.text)).toEqual(['Build it', "I'll review"])
  })

  test('long text is cut, and no choices or too many are refused', () => {
    expect(parseNextBlock('a'.repeat(400)).options[0]!.text).toHaveLength(300)
    expect(() => parseNextBlock('+ only an extra')).toThrow(/no choices/)
    expect(() => parseNextBlock('1\n2\n3\n4\n5')).toThrow(/at most 4/)
    expect(() => parseNextBlock('a\n+ 1\n+ 2\n+ 3\n+ 4')).toThrow(/at most 3/)
  })
})

describe('isLastReply', () => {
  const block = 'Continue\nReview first'
  const reply = { role: 'assistant', text: `Done.\n\n\`\`\`next\n${block}\n\`\`\`` }

  test('true while the reply with the block is the last thing said', () => {
    expect(isLastReply([{ role: 'user', text: 'go' }, reply], block)).toBe(true)
  })

  test('notices and tool lines after it do not count; a new message does', () => {
    expect(isLastReply([reply, { role: 'notice', text: 'x' }, { role: 'tool', text: '' }], block)).toBe(true)
    expect(isLastReply([reply, { role: 'user', text: 'ok' }], block)).toBe(false)
    expect(isLastReply([reply, { role: 'user', text: 'ok' }, { role: 'assistant', text: 'sure' }], block)).toBe(false)
  })

  test('an earlier reply with the same block is not the last', () => {
    expect(isLastReply([reply, { role: 'user', text: 'again' }, { role: 'assistant', text: 'no block' }], block)).toBe(false)
    expect(isLastReply([], block)).toBe(false)
  })
})

describe('onlyWaiting', () => {
  test('a turn held open by background work can be replied to', () => {
    expect(onlyWaiting([{ tool: { status: 'done' } }, {}], 1)).toBe(true)
  })

  test('not while Claude is working, or is asking something', () => {
    expect(onlyWaiting([], 0)).toBe(false)
    expect(onlyWaiting([{ tool: { status: 'running' } }], 1)).toBe(false)
    expect(onlyWaiting([{ permission: { state: 'pending' } }], 1)).toBe(false)
  })
})
