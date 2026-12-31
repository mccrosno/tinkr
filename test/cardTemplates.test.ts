// Card templates: what card.json may say, which settings a card gets, what the sandboxed
// page may tell Tinkr, and which writes to the cards folder are covered by "for this chat".

import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { templateFingerprint } from '../shared/cardTemplates'
import { frameGraph, readFrameMessage, templateDocument, themeCss, FRAME_LIMITS } from '../src/chat/templates/frame'
import { paramLines, paramValues, parseManifest, readManifest, writtenValue } from '../src/chat/templates/manifest'
import { cardOf, decide, isCardFile } from '../sidecar/src/tools'
import { pluginBlocksPrompt } from '../sidecar/src/replyBlocks'

const dice = {
  name: 'dice-tray',
  title: 'Dice tray',
  description: 'Five dice.',
  params: [
    { key: 'quota', type: 'number', label: 'Quota', default: 25, min: 0 },
    { key: 'speed', type: 'select', label: 'Speed', options: ['slow', 'fast'], default: 'slow', user: true },
    { key: 'sparks', type: 'boolean', label: 'Sparks', default: true, user: true },
  ],
}
const manifest = readManifest(dice, 'dice-tray')

describe('card.json', () => {
  test('is read, with what it leaves out filled in', () => {
    expect(manifest).toMatchObject({ name: 'dice-tray', version: 1, data: false, height: { min: 120, max: 560 } })
    expect(parseManifest('\uFEFF{"name":"a"}', 'a').title).toBe('a')
  })

  test('says what is wrong', () => {
    const wrong = (more: object, folder = 'dice-tray') => () => readManifest({ ...dice, ...more }, folder)
    expect(wrong({}, 'other')).toThrow('have to match')
    expect(wrong({ name: 'Dice' }, 'Dice')).toThrow('lowercase')
    expect(wrong({ height: { min: 500, max: 100 } })).toThrow('more than')
    expect(wrong({ data: true, params: [{ key: 'where', type: 'text', label: 'W', default: '' }] })).toThrow('already use')
    // Without data, a data line's name is free to use.
    expect(wrong({ params: [{ key: 'rank', type: 'number', label: 'Rank', default: 1 }] })).not.toThrow()
    expect(wrong({ params: [{ key: 'rows', type: 'number', label: 'Rows', default: 1 }] })).toThrow('already use')
    expect(wrong({ params: [{ key: 'skin', type: 'text', label: 'S', default: '' }] })).toThrow('already use')
    expect(wrong({ params: [{ key: 'dice-count', type: 'number', label: 'D', default: 1 }] })).toThrow('letters only')
    expect(wrong({ params: [{ key: 'n', type: 'number', label: 'N', default: 'many' }] })).toThrow('param "n"')
    expect(() => parseManifest('{', 'a')).toThrow("isn't JSON")
  })

  test('heights stay within what a card can be', () => {
    expect(readManifest({ ...dice, height: { min: 1, max: 99999 } }, 'dice-tray').height).toEqual({ min: 40, max: 1200 })
  })
})

describe("a card's settings", () => {
  test('come from its lines, and a wrong one is reported', () => {
    expect(paramLines('quota: 100\n\nSpeed: fast', manifest)).toEqual({ quota: '100', speed: 'fast' })
    expect(() => paramLines('quotas: 1', manifest)).toThrow('It takes: quota, speed, sparks.')
    expect(() => writtenValue(manifest.params[0]!, 'lots')).toThrow('a number')
    expect(() => writtenValue(manifest.params[1]!, 'medium')).toThrow('slow, fast')
    expect(writtenValue(manifest.params[2]!, 'no')).toBe(false)
  })

  test('the menu beats the line, which beats a saved default, which beats the template', () => {
    expect(paramValues(manifest, {}, undefined, undefined)).toEqual({ quota: 25, speed: 'slow', sparks: true })
    expect(paramValues(manifest, { speed: 'fast' }, { speed: 'slow', sparks: false }, undefined)).toEqual({ quota: 25, speed: 'fast', sparks: false })
    expect(paramValues(manifest, { speed: 'fast' }, undefined, { speed: 'slow', quota: 999 })).toEqual({ quota: 25, speed: 'slow', sparks: true })
  })

  test('a saved value that no longer fits is ignored', () => {
    expect(paramValues(manifest, {}, { speed: 'warp' }, { sparks: 'yes' })).toEqual({ quota: 25, speed: 'slow', sparks: true })
  })
})

describe('the page a template runs in', () => {
  const theme = { tokens: { '--tk-text': '#fff', '--other': 'x', '--tk-evil': 'red}</style><script>x()</script>' }, scroll: { thumb: '#333', hover: '#444' }, skin: 'neon"><b' }
  const init = { params: { quota: 1 }, data: { columns: [{ name: 'a', type: 'text' }], rows: [['</script><script>bad()</script>']] }, state: null, muted: false, visible: true }

  test('is sandboxed with no network, inside a frame of its own', () => {
    const doc = templateDocument('<p>hi</p>', init, theme)
    expect(doc).toContain("default-src 'none'")
    expect(doc).toContain('<iframe sandbox="allow-scripts" referrerpolicy="no-referrer"')
    expect(doc).not.toContain('allow-same-origin')
  })

  test("data, the theme and css: can't break out of their elements", () => {
    const inner = templateDocument('<p>hi</p>', init, theme, 'p { color: red } </style><script>no()</script>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    expect(inner).not.toContain('</script><script>bad()')
    expect(inner).toContain('\\u003c/script>')
    expect(inner).not.toContain('</style><script>no()')
    expect(inner).toContain('data-tk-skin="neonb"')
    expect(themeCss(theme)).not.toContain('</style>')
    expect(themeCss(theme)).toContain('--tk-text:#fff')
    expect(themeCss(theme)).not.toContain('--other')
  })

  test('the script of tk parses', () => {
    const doc = templateDocument('', init, theme).replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    const script = /<script>(\(function\(init\)[\s\S]*?)<\/script>/.exec(doc)![1]!
    expect(() => new Function(script)).not.toThrow()
  })
})

describe('what a template may tell Tinkr', () => {
  const read = (type: string, more: object = {}) => readFrameMessage({ tkPage: 'tk', type, ...more })

  test('anything else is dropped', () => {
    expect(readFrameMessage(null)).toBeNull()
    expect(readFrameMessage({ type: 'tell', text: 'x' })).toBeNull()
    expect(read('reply', { text: 'send this' })).toBeNull()
    expect(read('height', { value: Number.NaN })).toBeNull()
    expect(read('height', { value: -3 })).toBeNull()
  })

  test('sizes are limited', () => {
    expect((read('tell', { text: 'a'.repeat(9999) }) as { text: string }).text).toHaveLength(FRAME_LIMITS.tell)
    expect(read('state', { value: 'a'.repeat(FRAME_LIMITS.state) })).toBeNull()
    expect(read('state', { value: { on: [1] } })).toEqual({ type: 'state', value: { on: [1] } })
    const hover = read('hover', { x: 1, y: 2, rows: Array.from({ length: 40 }, () => ({ label: 'l', value: 3, junk: {} })) }) as { content: { rows: unknown[] } }
    expect(hover.content.rows).toHaveLength(FRAME_LIMITS.rows)
    expect(hover.content.rows[0]).toEqual({ label: 'l', value: '3' })
    expect(read('data', { table: { columns: ['a'], rows: Array.from({ length: FRAME_LIMITS.tableCells + 1 }, () => [1]) } })).toBeNull()
    expect(read('data', { table: { columns: ['a', 'b'], rows: [[{ toString: 'no' }]] } })).toEqual({ type: 'data', table: { columns: ['a', 'b'], rows: [['', null]] } })
  })

  test('a graph is checked and ranked for the layout', () => {
    const { flow, width } = frameGraph({ links: [{ from: 'A', to: 'B', label: 'go' }, { from: 'B', to: 'A' }], shapes: { A: 'start', B: 'star' }, width: 50 })
    expect(flow.rows).toEqual([['A'], ['B']])
    expect([...flow.shapes]).toEqual([['A', 'start']])
    expect(width).toBe(200)
    expect(() => frameGraph({ links: [{ from: 'A' }] })).toThrow('"to"')
    expect(() => frameGraph({ nodes: Array.from({ length: 301 }, (_, i) => `n${i}`) })).toThrow('too big')
  })
})

describe('permission', () => {
  const config = join(import.meta.dir, 'config')
  const plugins = join(config, 'plugins')
  const card = (...parts: string[]) => join(config, 'cards', ...parts)

  test("only a template's two files count as template changes", () => {
    expect(cardOf(card('dice-tray', 'card.html'), plugins)).toBe('dice-tray')
    expect(cardOf(card('dice-tray', 'card.json'), plugins)).toBe('dice-tray')
    for (const other of [card('dice-tray', 'other.js'), card('dice-tray', 'x', 'card.html'), card('card.html'), card('Dice', 'card.html'), join(config, 'settings.json'), card('..', 'plugins', 'card.html')]) {
      expect(cardOf(other, plugins)).toBeNull()
    }
  })

  test('is asked as a template change, and refused while planning', () => {
    const input = { file_path: card('dice-tray', 'card.html') }
    expect(decide('Write', input, undefined, plugins)).toEqual({ kind: 'ask', cardEdit: 'dice-tray' })
    expect(decide('Write', input, config, plugins)).toEqual({ kind: 'ask', cardEdit: 'dice-tray' })
    expect(decide('Write', input, undefined, plugins, true).kind).toBe('deny')
    expect(decide('Write', { file_path: card('dice-tray', 'notes.txt') }, undefined, plugins)).toEqual({ kind: 'ask', outside: true })
  })

  test('a file that would be new is covered', async () => {
    expect(await isCardFile(card('dice-tray', 'card.html'), plugins)).toBe(true)
  })
})

test('the approval is for the exact content', async () => {
  const one = await templateFingerprint('{"name":"a"}', '<p>')
  expect(one).toMatch(/^[0-9a-f]{64}$/)
  expect(await templateFingerprint('\uFEFF{"name":"a"}', '<p>')).toBe(one)
  expect(await templateFingerprint('{"name":"a"}', '<p> ')).not.toBe(one)
  expect(await templateFingerprint('{"name":"a"}<', 'p>')).not.toBe(one)
})

test('the agent is told only the names of templates', () => {
  const prompt = pluginBlocksPrompt([
    { name: 'dice-tray', plugin: 'cards', use: '', template: true },
    { name: 'descent-map', plugin: 'cards', use: '', template: true },
  ])
  expect(prompt).toContain('dice-tray, descent-map')
  expect(prompt).not.toContain('Plugins add')
  expect(pluginBlocksPrompt([{ name: 'x', plugin: 'p', use: 'does x' }, { name: 'dice-tray', plugin: 'cards', use: '', template: true }])).toContain('- x (from the plugin p): does x')
})
