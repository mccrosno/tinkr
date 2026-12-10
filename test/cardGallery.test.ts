import { expect, test } from 'bun:test'
import { groupBlocks, splitReply } from '../src/chat/blocks/split'
import { replyMarkdown } from '../src/chat/markdown'

const rows = (text: string) =>
  groupBlocks(splitReply(replyMarkdown, text, (name) => ['chart', 'stats', 'next'].includes(name)), (name) => name !== 'next').map((r) =>
    r.kind === 'cards' ? r.cards.map((c) => c.name).join('+') : r.kind === 'block' ? r.block.name : 'text',
  )

test('cards with only blank lines between them share a gallery', () => {
  expect(rows('```chart\na\n```\n\n\n```stats\nb\n```\nSee above.\n```chart\nc\n```')).toEqual(['chart+stats', 'text', 'chart'])
})

test('a card without a frame stays out and parts the ones around it', () => {
  expect(rows('```chart\na\n```\n```next\nx\n```\n```stats\nb\n```')).toEqual(['chart', 'next', 'stats'])
})

test('a gallery keeps its key as cards join it', () => {
  const key = (text: string) => groupBlocks(splitReply(replyMarkdown, text, () => true), () => true).map((r) => r.key)
  expect(key('Hi\n\n```chart\na\n```')).toEqual(key('Hi\n\n```chart\na\n```\n\n```chart\nb'))
})
