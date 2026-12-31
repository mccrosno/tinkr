import { describe, expect, test } from 'bun:test'
import { layoutFlow, type FlowLayout } from '../src/chat/blocks/flowLayout'
import { parseFlow } from '../src/chat/blocks/flowModel'

const MOCKUP = `direction: right
Alert -> Fixable?
Fixable? ->|yes| Remote fix
Fixable? ->|no| Dispatch -> Repair
start: Alert
decision: Fixable?
group: Field team | Dispatch | Repair`

type Rect = { left: number; right: number; top: number; bottom: number }
const overlap = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
const rects = (layout: FlowLayout) => ({
  boxes: new Map(layout.boxes.map((b) => [b.name, { left: b.x - b.width / 2, right: b.x + b.width / 2, top: b.y - b.height / 2, bottom: b.y + b.height / 2 }])),
  frames: layout.frames.map((f) => ({ left: f.x, right: f.x + f.width, top: f.y, bottom: f.y + f.height })),
})

describe('flow', () => {
  test('diagrams written before read the same, whatever their names look like', () => {
    const source = 'main() -> list[0]\nlist[0] -> -> |x|'
    expect(() => parseFlow(source)).toThrow()
    const flow = parseFlow('(optional) -> {id} -> <head>\n{id} -> |x|\nStep 1: Build -> end: of file\nstart: the server -> a | b\ndirection: north\nend: Nothing')
    expect(flow.rows.flat().sort()).toEqual(['(optional)', '<head>', 'Step 1: Build', 'a | b', 'direction: north', 'end: Nothing', 'end: of file', 'start: the server', '{id}', '|x|'])
    expect(flow.links.every((l) => !l.label)).toBe(true)
    expect([flow.direction, flow.shapes.size, flow.groups.length]).toEqual(['down', 0, 0])
  })

  test('shapes, edge labels, direction and groups', () => {
    const flow = parseFlow(MOCKUP)
    expect(flow.rows).toEqual([['Alert'], ['Fixable?'], ['Remote fix', 'Dispatch'], ['Repair']])
    expect(flow.links.map((l) => l.label)).toEqual([undefined, 'yes', 'no', undefined])
    expect(flow.direction).toBe('right')
    expect([...flow.shapes]).toEqual([['Alert', 'start'], ['Fixable?', 'decision']])
    expect(flow.groups).toEqual([{ title: 'Field team', members: ['Dispatch', 'Repair'] }])
  })

  test('mistakes are said', () => {
    expect(() => parseFlow('A -> B\ngroup: G | A | C')).toThrow('isn\'t a box')
    expect(() => parseFlow('A -> B\ngroup: G | A\ngroup: H | A')).toThrow('two groups')
    expect(() => parseFlow('A ->|x|')).not.toThrow()
    expect(() => parseFlow('direction: right')).toThrow('no boxes')
    expect(() => parseFlow(Array.from({ length: 301 }, (_, i) => `b${i}`).join('\n'))).toThrow('at most 300')
  })

  test('a plain diagram is laid out as before', () => {
    const layout = layoutFlow(parseFlow('A -> B\nA -> C'), 400)
    expect(layout).toMatchObject({ width: 400, height: 102, direction: 'down' })
    expect(layout.boxes.map((b) => [b.name, b.x, b.y - b.height / 2, b.width])).toEqual([['A', 200, 1, 188], ['B', 100, 67, 188], ['C', 300, 67, 188]])
    expect(layout.edges[0]!.path).toStartWith('M200 35V51H100V67')
  })

  test('left to right when there is room, top down when there is not', () => {
    const flow = parseFlow(MOCKUP)
    const wide = layoutFlow(flow, 700)
    expect(wide.direction).toBe('right')
    expect(wide.width).toBe(700)
    expect(wide.boxes.find((b) => b.name === 'Repair')!.x).toBeGreaterThan(wide.boxes.find((b) => b.name === 'Alert')!.x)
    const narrow = layoutFlow(flow, 300)
    expect(narrow.direction).toBe('down')
    expect(narrow.width).toBe(300)
  })

  test('frames hold their own boxes only, and nothing overlaps', () => {
    const source = 'A -> B -> C\nA -> D -> E\nB -> E\nA -> F\ngroup: One | B | C\ngroup: Two | D | E'
    for (const direction of ['down', 'right']) {
      for (const width of [320, 900]) {
        const flow = parseFlow(`direction: ${direction}\n${source}`)
        const layout = layoutFlow(flow, width)
        const { boxes, frames } = rects(layout)
        flow.groups.forEach((group, g) => {
          for (const [name, box] of boxes) expect(overlap(box, frames[g]!)).toBe(group.members.includes(name))
        })
        expect(overlap(frames[0]!, frames[1]!)).toBe(false)
        const all = [...boxes.values()]
        all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(false)))
        for (const r of [...all, ...frames]) {
          expect(r.left).toBeGreaterThanOrEqual(0)
          expect(r.top).toBeGreaterThanOrEqual(0)
          expect(r.right).toBeLessThanOrEqual(layout.width)
          expect(r.bottom).toBeLessThanOrEqual(layout.height)
        }
      }
    }
  })
})
