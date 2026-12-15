import { describe, expect, test } from 'bun:test'
import { groupBlocks, MAX_LAYOUT_DEPTH, splitReply, type LayoutPart, type LayoutRules, type ReplyPart } from '../src/chat/blocks/split'
import { replyMarkdown } from '../src/chat/markdown'

const rules: LayoutRules = { has: (name) => ['beside', 'columns', 'row'].includes(name), slots: (name) => name === 'columns' }
const cards = ['stats', 'chart', 'media']
const parse = (text: string, layouts: LayoutRules | null = rules) => splitReply(replyMarkdown, text, (name) => cards.includes(name), {}, layouts ?? undefined)
const fence = (name: string, body = 'a | 1') => '```' + name + '\n' + body + '\n```'
const kinds = (parts: ReplyPart[]): string[] => parts.map((p) => (p.kind === 'layout' ? `layout:${p.name}[${kinds(p.children).join(',')}]` : p.kind === 'block' ? `block:${p.name}` : 'html'))

describe('layout containers in a reply', () => {
  test('a container holds the text and cards written inside it', () => {
    const parts = parse(`Before.\n\n:::beside right\n${fence('stats')}\n\nThe text that goes with it.\n:::\n\nAfter.`)
    expect(kinds(parts)).toEqual(['html', 'layout:beside[block:stats,html]', 'html'])
    const layout = parts[1] as LayoutPart
    expect(layout.props).toBe('right')
    expect(layout.closed).toBe(true)
  })

  test('props can follow the name in braces, with or without a space', () => {
    expect((parse(':::beside{side=left align=start}\nHi\n:::')[0] as LayoutPart).props).toBe('{side=left align=start}')
    expect((parse(':::beside {side=left}\nHi\n:::')[0] as LayoutPart).props).toBe('{side=left}')
    expect((parse(':::beside\nHi\n:::')[0] as LayoutPart).props).toBe('')
  })

  test('a line that looks like a container inside a code block is code', () => {
    const text = '```md\n:::beside\nnot a layout\n:::\n```'
    expect(kinds(parse(text))).toEqual(['html'])
    const tilde = '~~~\n:::beside\n~~~'
    expect(kinds(parse(tilde))).toEqual(['html'])
  })

  test('a code block inside a container does not end it early', () => {
    const parts = parse(':::beside\n```\n:::\n```\nafter the code\n:::\n\nOutside.')
    expect(kinds(parts)).toEqual(['layout:beside[html]', 'html'])
  })

  test('an unknown name leaves its content in the reply, nothing lost', () => {
    const parts = parse(':::tip\nRemember this.\n\n' + fence('stats') + '\n:::\n\nDone.')
    expect(kinds(parts)).toEqual(['html', 'block:stats', 'html'])
  })

  test('containers nest, with the same number of colons or more', () => {
    expect(kinds(parse(':::row\n:::beside\nIn.\n:::\nMore.\n:::'))).toEqual(['layout:row[layout:beside[html],html]'])
    expect(kinds(parse('::::row\n:::beside\nIn.\n:::\nMore.\n::::'))).toEqual(['layout:row[layout:beside[html],html]'])
  })

  test('one still being written is open to the end of the text, and not closed', () => {
    const parts = parse(':::beside right\nHalf a sentence and')
    expect(kinds(parts)).toEqual(['layout:beside[html]'])
    expect((parts[0] as LayoutPart).closed).toBe(false)
  })

  test('only so deep: below that a container is only its content', () => {
    let text = 'core'
    for (let i = 0; i <= MAX_LAYOUT_DEPTH + 1; i++) text = `:::row\n${text}\n:::`
    const depth = (parts: ReplyPart[]): number => Math.max(0, ...parts.map((p) => (p.kind === 'layout' ? 1 + depth(p.children) : 0)))
    expect(depth(parse(text))).toBe(MAX_LAYOUT_DEPTH)
    expect(JSON.stringify(parse(text))).toContain('core')
  })

  test('sections of a layout that takes them are split by a line of ---', () => {
    const parts = parse(':::columns\nOne.\n\n---\n\nTwo.\n\n---\n\nThree.\n:::')
    const layout = parts[0] as LayoutPart
    expect(layout.children.map((c) => c.slot)).toEqual([0, 1, 2])
  })

  test('--- in code, in a nested container, or in a layout without sections is left alone', () => {
    const inCode = parse(':::columns\nOne.\n\n```\n\n---\n\n```\n:::')[0] as LayoutPart
    expect(inCode.children.map((c) => c.slot)).toEqual([0])
    const nested = parse(':::columns\nOne.\n\n:::beside\nA\n\n---\n\nB\n:::\n:::')[0] as LayoutPart
    expect(new Set(nested.children.map((c) => c.slot))).toEqual(new Set([0]))
    const plain = parse(':::beside\nOne.\n\n---\n\nTwo.\n:::')[0] as LayoutPart
    expect(plain.children.every((c) => c.slot === undefined)).toBe(true)
  })

  test('without layouts to look for, a ::: line is only text', () => {
    expect(kinds(parse(':::beside\nHi\n:::', null))).toEqual(['html'])
  })

  test('a reply with no containers comes out as it did before', () => {
    const text = `Text.\n\n${fence('stats')}\n\nMore.`
    expect(JSON.stringify(parse(text))).toBe(JSON.stringify(parse(text, null)))
  })

  test('a container inside a list or quote is not looked for', () => {
    expect(kinds(parse('- item\n    :::beside\n    in\n    :::'))).toEqual(['html'])
    expect(kinds(parse('> :::beside\n> in\n> :::'))).toEqual(['html'])
  })
})

describe('rows of a layout', () => {
  test('its children are rows with their sections; cards are not paged together or floated', () => {
    const parts = parse(':::row\n' + fence('stats') + '\n\n' + fence('chart@right') + '\n\nText.\n:::')
    const rows = groupBlocks(parts, () => true, () => true)
    expect(rows).toHaveLength(1)
    const layout = rows[0]!
    if (layout.kind !== 'layout') throw new Error('expected a layout row')
    expect(layout.children.map((c) => c.row.kind)).toEqual(['block', 'block', 'html'])
    expect(layout.children.every((c) => c.slot === 0)).toBe(true)
  })

  test('each section keeps its own rows, with keys that stay apart', () => {
    const parts = parse(':::columns\nOne.\n\n---\n\nTwo.\n:::')
    const layout = groupBlocks(parts, () => true)[0]!
    if (layout.kind !== 'layout') throw new Error('expected a layout row')
    expect(layout.children.map((c) => c.slot)).toEqual([0, 1])
    expect(new Set(layout.children.map((c) => c.row.key)).size).toBe(2)
  })
})
