// A block placed beside the text: ```stats@right. The parsing and the grouping rules; the
// float itself is CSS (ReplyBlock.vue, MessageBody.vue) and needs a real browser.

import { expect, test } from 'bun:test'
import { replyMarkdown } from '../src/chat/markdown'
import { groupBlocks, leadingBlocks, splitFenceWord, splitReply } from '../src/chat/blocks/split'

const known = ['chart', 'stats', 'table']
const parts = (text: string) => splitReply(replyMarkdown, text, (name) => known.includes(name))
const fence = (info: string, body = 'a | 1') => '```' + info + '\n' + body + '\n```\n'

test('a fence word may end in @right or @left', () => {
  expect(splitFenceWord('stats')).toEqual({ name: 'stats' })
  expect(splitFenceWord('stats@right')).toEqual({ name: 'stats', place: 'right' })
  expect(splitFenceWord('chart@left')).toEqual({ name: 'chart', place: 'left' })
  // Anything else is ignored, so a slip still draws the block between the paragraphs.
  expect(splitFenceWord('stats@center')).toEqual({ name: 'stats' })
  expect(splitFenceWord('stats@')).toEqual({ name: 'stats' })
})

test('a placed block keeps its name and its title', () => {
  const [block] = parts(fence('stats@right Heat'))
  expect(block).toMatchObject({ kind: 'block', name: 'stats', title: 'Heat', place: 'right', closed: true })
  expect(parts(fence('stats Heat'))[0]).not.toHaveProperty('place')
})

test('a name that is not a block stays code even with a placement', () => {
  expect(parts(fence('python@right'))).toHaveLength(1)
  expect(parts(fence('python@right'))[0]!.kind).toBe('html')
})

test('a block beside the text is never part of a gallery', () => {
  const text = fence('chart') + '\n' + fence('stats@right') + '\n' + fence('chart')
  const rows = groupBlocks(parts(text), () => true, () => true)
  // Without the placement the three cards would be one gallery.
  expect(groupBlocks(parts(fence('chart') + '\n' + fence('stats') + '\n' + fence('chart')), () => true).map((r) => r.kind)).toEqual(['cards'])
  expect(rows.map((r) => r.kind)).toEqual(['cards', 'block', 'cards'])
  expect(rows[1]).toMatchObject({ kind: 'block', block: { name: 'stats', place: 'right' } })
})

test('a block that may not float keeps its place between the paragraphs, without the placement', () => {
  const rows = groupBlocks(parts(fence('table@right')), () => true, () => false)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ kind: 'cards' })
  expect(rows[0]!.kind === 'cards' && rows[0]!.cards[0]!.place).toBeUndefined()
})

test('a block with no frame is not floated', () => {
  const rows = groupBlocks(parts(fence('stats@left')), () => false, () => false)
  expect(rows[0]).toMatchObject({ kind: 'block', block: { name: 'stats' } })
  expect(rows[0]!.kind === 'block' && rows[0]!.block.place).toBeUndefined()
})

test('a placed block at the start of a reply is not a leading card', () => {
  const text = fence('stats@right Heat') + '\nSome text.\n'
  const { blocks, rest } = leadingBlocks(replyMarkdown, text, (name) => known.includes(name))
  expect(blocks).toEqual([])
  expect(rest).toBe(text)
  // An ordinary one still is.
  expect(leadingBlocks(replyMarkdown, fence('stats Heat') + '\nText.\n', (name) => known.includes(name)).blocks).toHaveLength(1)
})

test('cards placed on the same side with nothing between them stack in one column', () => {
  const rows = groupBlocks(parts(fence('stats@right') + '\n' + fence('chart@right') + '\n' + fence('table@right')), () => true, () => true)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ kind: 'asides', place: 'right' })
  expect(rows[0]!.kind === 'asides' && rows[0]!.blocks.map((b) => b.name)).toEqual(['stats', 'chart', 'table'])
})

test('a paragraph, or the other side, starts a new column', () => {
  const split = groupBlocks(parts(fence('stats@right') + '\nwords\n\n' + fence('chart@right')), () => true, () => true)
  expect(split.map((r) => r.kind)).toEqual(['block', 'html', 'block'])
  const sides = groupBlocks(parts(fence('stats@right') + '\n' + fence('chart@left')), () => true, () => true)
  expect(sides.map((r) => r.kind)).toEqual(['block', 'block'])
})
