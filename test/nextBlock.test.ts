// The "next" block: reading its choices, and when its buttons may be pressed.

import { describe, expect, test } from 'bun:test'
import { isLastReply } from '../src/chat/blocks/next'
import { parseNext } from '../src/chat/blocks/parse'

describe('parseNext', () => {
  test('a label alone is also what is sent; "label | message" sends the message', () => {
    expect(parseNext("Continue with the next part\nI'll review first | I'll review this first, so wait for me")).toEqual([
      { label: 'Continue with the next part', message: 'Continue with the next part' },
      { label: "I'll review first", message: "I'll review this first, so wait for me" },
    ])
  })

  test('a message may hold a bar; empty lines are skipped', () => {
    expect(parseNext('\nA | x | y\n\nB')).toEqual([
      { label: 'A', message: 'x | y' },
      { label: 'B', message: 'B' },
    ])
  })

  test('long text is cut, and no choices or too many are refused', () => {
    expect(parseNext('a'.repeat(150))[0]!.label).toHaveLength(100)
    expect(() => parseNext('  \n')).toThrow(/no choices/)
    expect(() => parseNext('1\n2\n3\n4\n5')).toThrow(/at most 4/)
    expect(() => parseNext(' | only a message')).toThrow(/no label/)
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

describe('parseNextBlock', () => {
  test('lines starting with > are a summary above the choices', async () => {
    const { parseNextBlock } = await import('../src/chat/blocks/parse')
    expect(parseNextBlock('> Done: two files changed.\n> Tests pass.\nReview the diff\nShip it | Go ahead and commit')).toEqual({
      summary: 'Done: two files changed.\nTests pass.',
      options: [
        { label: 'Review the diff', message: 'Review the diff' },
        { label: 'Ship it', message: 'Go ahead and commit' },
      ],
    })
  })

  test('stray quotation marks, even unmatched ones, are dropped; apostrophes stay', () => {
    expect(parseNext('"Build a carousel\n"Make it a plugin | "Make a plugin"\nI\'ll review')).toEqual([
      { label: 'Build a carousel', message: 'Build a carousel' },
      { label: 'Make it a plugin', message: 'Make a plugin' },
      { label: "I'll review", message: "I'll review" },
    ])
  })
})
