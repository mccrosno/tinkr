import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { parseFence } from '../shared/data/query'
import { compareFromData, drawCompare, isDataCompare, parseCompare } from '../src/chat/blocks/compareCard'
import type { BuiltInContext } from '../src/chat/blocks/nextCard'
import { takeStyling } from '../src/chat/blocks/styling'
import { loadData } from '../src/data/load'
import type { BlockData } from '../src/plugins/api'

const TWO = `=== Postgres
Cost: $20
+ Mature
- Needs a server

=== SQLite
Cost: free
Setup: none
+ One file`

const load = async (source: string): Promise<BlockData> => {
  const fence = parseFence(source, ['name'])
  return { ...(await loadData(fence.query, null)), options: fence.options }
}

class FakeElement {
  attributes: Record<string, string> = {}
  dataset: Record<string, string> = {}
  kids: (FakeElement | string)[] = []
  listeners: Record<string, () => void> = {}
  classes = new Set<string>()
  classList = { toggle: (name: string, on: boolean) => void (on ? this.classes.add(name) : this.classes.delete(name)) }
  constructor(public tag: string) {}
  setAttribute(name: string, value: string) {
    this.attributes[name] = value
    if (name === 'class') for (const c of value.split(' ')) this.classes.add(c)
  }
  append(...kids: (FakeElement | string)[]) {
    this.kids.push(...kids)
  }
  addEventListener(name: string, listener: () => void) {
    this.listeners[name] = listener
  }
  get textContent(): string {
    return this.kids.map((k) => (typeof k === 'string' ? k : k.textContent)).join('')
  }
  set textContent(text: string) {
    this.kids = [text]
  }
  all(className: string): FakeElement[] {
    const inside = this.kids.flatMap((k) => (typeof k === 'string' ? [] : k.all(className)))
    return this.classes.has(className) ? [this, ...inside] : inside
  }
}

const realDocument = (globalThis as { document?: unknown }).document
beforeAll(() => void Object.assign(globalThis, { document: { createElement: (tag: string) => new FakeElement(tag) } }))
afterAll(() => void Object.assign(globalThis, { document: realDocument }))

function draw(source: string, kept: unknown = null) {
  const told: string[] = []
  const saved: unknown[] = []
  const host = new FakeElement('div')
  const block = { source, state: { get: () => kept, set: (v: unknown) => void saved.push(v) }, tell: (text: string) => void told.push(text) }
  drawCompare(host as unknown as HTMLElement, block as unknown as BuiltInContext)
  const options = host.all('tkb-compare-option')
  const buttons = host.all('tkb-compare-pick')
  const pressed = () => buttons.map((b) => b.attributes['aria-pressed'])
  return { host, options, buttons, pressed, told, saved }
}

describe('compare', () => {
  test('options with their values and points; labels are shared', () => {
    const { labels, options } = parseCompare(TWO)
    expect(labels).toEqual(['Cost', 'Setup'])
    expect(options[0]).toEqual({ name: 'Postgres', values: [{ label: 'Cost', value: '$20' }], points: [{ pro: true, text: 'Mature' }, { pro: false, text: 'Needs a server' }] })
    expect(options[1]!.values).toHaveLength(2)
  })

  test('mistakes are said', () => {
    expect(() => parseCompare('')).toThrow('no options')
    expect(() => parseCompare('Cost: 8')).toThrow('comes before any option')
    expect(() => parseCompare('===')).toThrow('no name')
    expect(() => parseCompare('=== A\njust words')).toThrow('isn\'t "+ pro"')
    expect(() => parseCompare('=== A\nCost:')).toThrow('nothing after it')
    expect(() => parseCompare('=== A\nCost: 1\nCost: 2')).toThrow('twice')
    expect(() => parseCompare('=== A\n=== A')).toThrow('Two options')
    expect(() => parseCompare(Array.from({ length: 201 }, (_, i) => `=== o${i}`).join('\n'))).toThrow('at most 200')
  })

  test('styling lines are taken out first, and a typed "from:" is only a label', () => {
    const { source } = takeStyling('skin: paper\nstyle column Cost: color ok\n=== A\nfrom: Boston')
    expect(isDataCompare(source)).toBe(false)
    expect(parseCompare(source).options[0]!.values).toEqual([{ label: 'from', value: 'Boston' }])
    expect(isDataCompare('from: a.csv')).toBe(true)
    expect(isDataCompare('limit: 3\nrows:\na\n1')).toBe(true)
  })

  test('from data, each row is an option and the other columns are its values', async () => {
    const data = await load('rows:\nprice,plan,seats\n8,Basic,1\n20,Pro,')
    expect(compareFromData(data)).toEqual({
      labels: ['price', 'seats'],
      options: [
        { name: 'Basic', values: [{ label: 'price', value: '8' }, { label: 'seats', value: '1' }], points: [] },
        { name: 'Pro', values: [{ label: 'price', value: '20' }, { label: 'seats', value: '–' }], points: [] },
      ],
    })
    expect(compareFromData(await load('name: price\nrows:\nprice,plan\n8,Basic')).options[0]!.name).toBe('8')
    await expect(load('name: nope\nrows:\na\nx').then(compareFromData)).rejects.toThrow('no "nope" column')
    await expect(load(`rows:\na\n${Array.from({ length: 201 }, (_, i) => `x${i}`).join('\n')}`).then(compareFromData)).rejects.toThrow('limit: 200')
  })

  test('picking says which, switching replaces it, and unpicking clears it', () => {
    const card = draw(TWO)
    expect(card.told).toEqual([])
    expect(card.pressed()).toEqual(['false', 'false'])
    card.buttons[0]!.listeners.click!()
    card.buttons[1]!.listeners.click!()
    expect(card.pressed()).toEqual(['false', 'true'])
    expect(card.options.map((o) => o.dataset.tkState)).toEqual([undefined, 'picked'] as string[])
    expect(card.buttons[1]!.textContent).toBe('✓ Picked')
    card.buttons[1]!.listeners.click!()
    expect(card.told).toEqual(['Picked "Postgres".', 'Picked "SQLite".', ''])
    expect(card.saved).toEqual(['Postgres', 'SQLite', null])
    expect(card.pressed()).toEqual(['false', 'false'])
  })

  test('a kept pick is shown again without saying it again; one that is gone is not', () => {
    const card = draw(TWO, 'SQLite')
    expect(card.pressed()).toEqual(['false', 'true'])
    expect(card.told).toEqual([])
    expect(draw(TWO, 'Gone').pressed()).toEqual(['false', 'false'])
  })

  test('every option has every label, and the text goes in as text', () => {
    const card = draw('=== <b>A</b>\nCost: 1\n=== B')
    expect(card.host.all('tkb-compare-row').map((r) => r.textContent)).toEqual(['Cost1', 'Cost–'])
    expect(card.options[0]!.attributes['data-node']).toBe('<b>A</b>')
    expect(card.options[0]!.attributes.style).toBe('grid-row: span 3')
    expect(card.host.all('tkb-compare-points')).toHaveLength(0)
  })
})
