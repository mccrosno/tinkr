import { afterEach, describe, expect, test } from 'bun:test'
import type { ReplyNode } from '../src/plugins/api'
import { splitReply, MAX_LAYOUT_DEPTH, type ReplyPart } from '../src/chat/blocks/split'
import { replyMarkdown } from '../src/chat/markdown'
import { addReplyTreeHook, applyReplyTree, MAX_TREE_NODES, type TreeRules } from '../src/chat/layouts/tree'
import { layoutFor, layoutNotes, layoutRules, registerLayout } from '../src/chat/layouts/registry'
import { BUILT_IN_LAYOUTS } from '../src/chat/layouts/builtins'

const rules: TreeRules = { isBlock: (n) => n === 'stats', isLayout: (n) => ['row', 'beside'].includes(n) }
const reply = (text: string) => splitReply(replyMarkdown, text, rules.isBlock, {}, { has: rules.isLayout, slots: () => false })
const kinds = (parts: readonly ReplyPart[]): string[] => parts.map((p) => (p.kind === 'layout' ? `${p.name}[${kinds(p.children).join(',')}]` : p.kind))

const disposers: { dispose(): void }[] = []
const hook = (fn: Parameters<typeof addReplyTreeHook>[1]) => void disposers.push(addReplyTreeHook('test', fn))
afterEach(() => void disposers.splice(0).forEach((d) => d.dispose()))

describe('plugins reshaping a reply', () => {
  const text = 'One.\n\n```stats\nA | 1\n```\n\nTwo.'

  test('with no hook the reply is as it was read', () => {
    const parts = reply(text)
    expect(applyReplyTree(parts, null, rules)).toBe(parts)
  })

  test('a hook can wrap parts in a layout and move them', () => {
    hook((tree) => [{ kind: 'layout', name: 'row', props: '', closed: true, children: [...tree].reverse() }])
    expect(kinds(applyReplyTree(reply(text), null, rules))).toEqual(['row[html,block,html]'])
  })

  test('it can drop parts, and a block it hands back unchanged keeps what it had', () => {
    hook((tree) => tree.filter((n) => n.kind !== 'html'))
    const out = applyReplyTree(reply(text), null, rules)
    expect(kinds(out)).toEqual(['block'])
  })

  test('text cannot be made up: an html part has to be one it was given', () => {
    hook((tree) => [...tree, { kind: 'html', html: '<img src=x onerror=alert(1)>' } as ReplyNode])
    const parts = reply(text)
    expect(applyReplyTree(parts, null, rules)).toBe(parts)
  })

  test('a layout or block that is not registered is refused, the whole answer with it', () => {
    hook(() => [{ kind: 'layout', name: 'nope', props: '', closed: true, children: [] }])
    const parts = reply(text)
    expect(applyReplyTree(parts, null, rules)).toBe(parts)
    hook(() => [{ kind: 'block', name: 'nope', title: '', source: '', closed: true }])
    expect(applyReplyTree(parts, null, rules)).toBe(parts)
  })

  test('a block it makes up is drawn if the block exists', () => {
    hook((tree) => [...tree, { kind: 'block', name: 'stats', title: 'Added', source: 'B | 2', closed: true }])
    const out = applyReplyTree(reply(text), null, rules)
    expect(kinds(out)).toEqual(['html', 'block', 'html', 'block'])
  })

  test('a hook that throws, or answers with something else, changes nothing', () => {
    const parts = reply(text)
    hook(() => {
      throw new Error('broken')
    })
    expect(applyReplyTree(parts, null, rules)).toBe(parts)
    hook(() => 'text' as never)
    expect(applyReplyTree(parts, null, rules)).toBe(parts)
    hook(() => [null as never])
    expect(applyReplyTree(parts, null, rules)).toBe(parts)
  })

  test('layers deeper than allowed, or too many parts, are refused', () => {
    let deep: ReplyNode = { kind: 'layout', name: 'row', props: '', closed: true, children: [] }
    for (let i = 0; i <= MAX_LAYOUT_DEPTH; i++) deep = { kind: 'layout', name: 'row', props: '', closed: true, children: [deep] }
    hook(() => [deep])
    const parts = reply(text)
    expect(applyReplyTree(parts, null, rules)).toBe(parts)
    disposers.splice(0).forEach((d) => d.dispose())
    hook(() => Array.from({ length: MAX_TREE_NODES + 1 }, () => ({ kind: 'block', name: 'stats', title: '', source: 'x | 1', closed: true }) as ReplyNode))
    expect(applyReplyTree(parts, null, rules)).toBe(parts)
  })

  test('the next hook sees what the one before it made, and removing a hook stops it', () => {
    hook((tree) => [{ kind: 'layout', name: 'row', props: '', closed: true, children: tree }])
    let seen = ''
    const mine = addReplyTreeHook('test', (tree) => void (seen = tree.map((n) => n.kind).join(',')))
    applyReplyTree(reply(text), null, rules)
    expect(seen).toBe('layout')
    mine.dispose()
    seen = ''
    applyReplyTree(reply(text), null, rules)
    expect(seen).toBe('')
  })

  test('what a hook is shown cannot be changed', () => {
    hook((tree) => {
      expect(() => Object.assign(tree[0]!, { kind: 'block' })).toThrow()
    })
    applyReplyTree(reply(text), null, rules)
  })
})

describe('the layout registry', () => {
  const owned: { dispose(): void }[] = []
  afterEach(() => void owned.splice(0).forEach((d) => d.dispose()))
  const add = (name: string, over: object = {}, builtIn = false) => {
    const d = registerLayout(builtIn ? 'tinkr' : 'plug', builtIn, { name, render() {}, ...over })
    owned.push(d)
    return d
  }

  test('the last one registered for a name is used, and removing it brings the other back', () => {
    const first = add('mine', { claude: 'first' })
    const second = add('mine', { claude: 'second' })
    expect(layoutFor('mine')!.def.claude).toBe('second')
    second.dispose()
    expect(layoutFor('mine')!.def.claude).toBe('first')
    first.dispose()
    expect(layoutFor('mine')).toBeUndefined()
  })

  test('names and definitions are checked', () => {
    expect(() => registerLayout('p', false, { name: 'Bad Name', render() {} })).toThrow('lowercase')
    expect(() => registerLayout('p', false, { name: 'ok', render: 3 as never })).toThrow('render')
    expect(() => registerLayout('p', false, { name: 'ok', props: Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`p${i}`, { flag: true }])), render() {} })).toThrow('at most 12')
  })

  test('the reply parser is told which layouts exist and which take sections', () => {
    add('cols', { slots: true })
    expect(layoutRules.has('cols')).toBe(true)
    expect(layoutRules.slots('cols')).toBe(true)
    expect(layoutRules.has('absent')).toBe(false)
  })

  test('the agent is told only about plugins’ layouts that have a line, not Tinkr’s own', () => {
    add('quiet')
    add('loud', { claude: '  Use   it\nwell. ' })
    add('own', { claude: 'built in' }, true)
    expect(layoutNotes().filter((n) => ['quiet', 'loud', 'own'].includes(n.name))).toEqual([{ name: 'loud', plugin: 'plug', use: 'Use it well.', layout: true }])
  })

  test('a layout limited to some chats is only mentioned in those', () => {
    add('picky', { claude: 'only here', when: (chat: { projectId: string | null }) => chat.projectId === 'p1' })
    expect(layoutNotes({ projectId: 'p1' } as never).some((n) => n.name === 'picky')).toBe(true)
    expect(layoutNotes({ projectId: 'p2' } as never).some((n) => n.name === 'picky')).toBe(false)
  })

  test('Tinkr’s own layouts are valid definitions', () => {
    const disposers = BUILT_IN_LAYOUTS.map((l) => registerLayout('tinkr', true, l))
    owned.push(...disposers)
    for (const l of BUILT_IN_LAYOUTS) expect(layoutFor(l.name)?.builtIn).toBe(true)
    expect(layoutRules.slots('columns')).toBe(true)
    expect(layoutRules.slots('beside')).toBe(false)
  })
})
