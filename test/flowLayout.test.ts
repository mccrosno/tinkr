// The readability rules for diagrams (section 7 of docs/card-templates.md), measured.

import { describe, expect, test } from 'bun:test'
import { labelRect, layoutFlow, spaced, wrapName, type FlowLayout, type PlacedEdge } from '../src/chat/blocks/flowLayout'
import { parseFlow } from '../src/chat/blocks/flowModel'

/** The diagrams from Lutrosis that came out tangled. */
const FULL_LOOP = `start: New run
New run -> Round start
Round start -> Demon round?
Demon round? ->|yes: 5th round| Demon effect applies
Demon round? ->|no| Roll 5 dice
Demon effect applies -> Roll 5 dice
Roll 5 dice -> Add to round score
Add to round score -> Quota met?
Quota met? ->|no| Rolls left?
Rolls left? ->|yes, up to 4| Roll 5 dice
Rolls left? ->|no| Run lost
Quota met? ->|yes| Round 30?
Round 30? ->|yes| Run won
Round 30? ->|no| Earn Offerings
Earn Offerings -> Shop
Shop -> Forge round?
Forge round? ->|yes| Forge
Forge round? ->|no| Next round
Forge -> Next round
Next round -> Round start
Run lost -> End screen
Run won -> End screen
decision: Demon round?
decision: Quota met?
decision: Rolls left?
decision: Round 30?
decision: Forge round?
end: End screen
group: The round | Demon round? | Demon effect applies | Roll 5 dice | Add to round score | Quota met? | Rolls left?
group: Between rounds | Earn Offerings | Shop | Forge round? | Forge | Next round`

const SHORT_LOOP = `start: New run
New run -> Play a round -> Quota met?
Quota met? ->|no| Run lost
Quota met? ->|yes| Round 30?
Round 30? ->|yes| Run won
Round 30? ->|no| Earn Offerings
Earn Offerings -> Shop -> Forge round?
Forge round? ->|yes| Forge
Forge round? ->|no| Play a round
Forge -> Play a round
decision: Quota met?
decision: Round 30?
decision: Forge round?
end: Run lost
end: Run won`

const ONE_ROUND = `start: Round start
Round start -> Demon round?
Demon round? ->|yes| Demon effect applies
Demon round? ->|no| Roll 5 dice
Demon effect applies -> Roll 5 dice
Roll 5 dice -> Add to score -> Quota met?
Quota met? ->|yes| Round won
Quota met? ->|no| Rolls left?
Rolls left? ->|yes| Roll 5 dice
Rolls left? ->|no| Run lost
decision: Demon round?
decision: Quota met?
decision: Rolls left?
end: Round won
end: Run lost`

const FIXTURES = {
  'the full loop': FULL_LOOP,
  'the short loop': SHORT_LOOP,
  'one round': ONE_ROUND,
  'every box to every box below': 'A -> C\nA -> D\nB -> C\nB -> D',
  'there and back': 'A -> B\nB -> A\nB -> C\nC -> A',
  'a skip past a full rank': 'A -> B -> C -> D\nA -> E -> D\nA -> D',
}
const WIDTHS = [250, 400, 760, 1100]

type Run = { edge: number; flat: boolean; at: number; low: number; high: number }

function runs(layout: FlowLayout): Run[] {
  return layout.edges.flatMap((e, edge) =>
    e.points.slice(1).flatMap(([x, y], i) => {
      const [x0, y0] = e.points[i]!
      const flat = Math.abs(y - y0) < 0.5
      const [low, high] = flat ? [Math.min(x, x0), Math.max(x, x0)] : [Math.min(y, y0), Math.max(y, y0)]
      return high - low < 0.5 ? [] : [{ edge, flat, at: flat ? y : x, low, high }]
    }),
  )
}

const related = (a: PlacedEdge, b: PlacedEdge) => a.from === b.from || a.to === b.to

function crossings(layout: FlowLayout) {
  const all = runs(layout)
  return all
    .filter((r) => r.flat)
    .flatMap((h) => all.filter((v) => !v.flat && !related(layout.edges[h.edge]!, layout.edges[v.edge]!) && v.at > h.low + 0.5 && v.at < h.high - 0.5 && h.at > v.low + 0.5 && h.at < v.high - 0.5))
    .length
}

/** Pairs of unrelated lines lying along each other. */
function shared(layout: FlowLayout) {
  const all = runs(layout)
  return all.flatMap((a, i) =>
    all.slice(i + 1).flatMap((b) => {
      const [x, y] = [layout.edges[a.edge]!, layout.edges[b.edge]!]
      const along = a.flat === b.flat && Math.abs(a.at - b.at) < 3 && Math.min(a.high, b.high) - Math.max(a.low, b.low) > 2
      return a.edge !== b.edge && along && !related(x, y) ? [`${x.from}>${x.to} with ${y.from}>${y.to}`] : []
    }),
  )
}

/** Lines passing through a box that isn't one of their ends. */
function through(layout: FlowLayout) {
  return runs(layout).flatMap((r) => {
    const e = layout.edges[r.edge]!
    return layout.boxes.flatMap((b) => {
      if (b.name === e.from || b.name === e.to || b.name === e.into) return []
      const [left, right, top, bottom] = [b.x - b.width / 2, b.x + b.width / 2, b.y - b.height / 2, b.y + b.height / 2]
      const inside = r.flat ? r.at > top && r.at < bottom && r.low < right && r.high > left : r.at > left && r.at < right && r.low < bottom && r.high > top
      return inside ? [`${e.from}>${e.to} through ${b.name}`] : []
    })
  })
}

function labelClashes(layout: FlowLayout) {
  const rects = layout.edges.flatMap((e) => (e.label ? [{ name: `${e.from}>${e.to}`, ...labelRect(e.text!, e.label) }] : []))
  const boxes = layout.boxes.map((b) => ({ name: b.name, left: b.x - b.width / 2, right: b.x + b.width / 2, top: b.y - b.height / 2, bottom: b.y + b.height / 2 }))
  const lines = runs(layout).map((r) => ({ name: 'a line', left: r.flat ? r.low : r.at, right: r.flat ? r.high : r.at, top: r.flat ? r.at : r.low, bottom: r.flat ? r.at : r.high }))
  return rects.flatMap((a, i) =>
    [...boxes, ...lines, ...rects.slice(i + 1)].filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).map((b) => `${a.name} over ${b.name}`),
  )
}

describe('readable diagrams', () => {
  for (const [name, source] of Object.entries(FIXTURES)) {
    for (const direction of ['down', 'right']) {
      test(`${name}, ${direction}`, () => {
        for (const width of WIDTHS) {
          const layout = layoutFlow(parseFlow(`direction: ${direction}\n${source}`), width)
          if (layout.list) continue
          expect(through(layout)).toEqual([])
          expect(shared(layout)).toEqual([])
          expect(labelClashes(layout)).toEqual([])
          expect(layout.width).toBeLessThanOrEqual(width)
          const boxes = layout.boxes
          for (const [i, a] of boxes.entries()) {
            for (const b of boxes.slice(i + 1)) expect(Math.abs(a.x - b.x) >= (a.width + b.width) / 2 || Math.abs(a.y - b.y) >= (a.height + b.height) / 2).toBe(true)
          }
          for (const e of layout.edges) {
            for (const [x, y] of e.points) {
              expect(x).toBeGreaterThanOrEqual(0)
              expect(x).toBeLessThanOrEqual(layout.width)
              expect(y).toBeGreaterThanOrEqual(0)
              expect(y).toBeLessThanOrEqual(layout.height)
            }
          }
        }
      })
    }
  }

  test('the game loops are drawn, not listed, in a card of ordinary width', () => {
    for (const source of [FULL_LOOP, SHORT_LOOP, ONE_ROUND]) expect(layoutFlow(parseFlow(source), 500).list).toBe(false)
  })

  test('the main path is one straight line down', () => {
    const layout = layoutFlow(parseFlow(FULL_LOOP), 760)
    const x = new Map(layout.boxes.map((b) => [b.name, b.x]))
    const spine = ['New run', 'Round start', 'Demon round?', 'Roll 5 dice', 'Quota met?', 'Round 30?', 'Earn Offerings', 'Shop', 'Next round']
    expect(new Set(spine.map((n) => x.get(n))).size).toBe(1)
    expect(x.get('Run lost')!).toBeGreaterThan(x.get('New run')!)
    expect(layout.edges.filter((e) => e.main).every((e) => e.points.length === 2)).toBe(true)
    expect(layout.frames.length).toBe(2)
  })

  test('a line across most of the chart becomes a marker naming where it goes', () => {
    const layout = layoutFlow(parseFlow(FULL_LOOP), 760)
    expect(layout.boxes.filter((b) => b.jump).map((b) => b.lines[0])).toEqual(['↻ Round start'])
    expect(layout.edges.find((e) => e.into)).toMatchObject({ from: 'Next round', to: 'Round start' })
    const tallest = Math.max(...layout.edges.flatMap((e) => e.points.slice(1).map(([, y], i) => Math.abs(y - e.points[i]![1]))))
    expect(tallest).toBeLessThan(layout.height / 3)
  })

  test("a decision's branch leaves from its side and turns once, with its answer in words", () => {
    const layout = layoutFlow(parseFlow(ONE_ROUND), 760)
    const box = layout.boxes.find((b) => b.name === 'Quota met?')!
    const side = layout.edges.find((e) => e.from === 'Quota met?' && !e.main)!
    expect(side.points[0]).toEqual([box.x + box.width / 2, box.y])
    expect(side.points.length).toBe(3)
    expect(layout.legend).toEqual([])
  })

  test('few lines cross, and a crossing hops', () => {
    expect(crossings(layoutFlow(parseFlow(SHORT_LOOP), 760))).toBeLessThanOrEqual(1)
    expect(crossings(layoutFlow(parseFlow(ONE_ROUND), 760))).toBeLessThanOrEqual(1)
    expect(crossings(layoutFlow(parseFlow(FULL_LOOP), 760))).toBeLessThanOrEqual(3)
    const knot = layoutFlow(parseFlow('A -> C\nA -> D\nB -> C\nB -> D'), 400)
    expect(crossings(knot)).toBeGreaterThan(0)
    expect(knot.edges.some((e) => e.path.includes('A4 4'))).toBe(true)
  })

  test('a label used three times becomes a kind of line', () => {
    const layout = layoutFlow(parseFlow('A ->|buys| B\nA ->|buys| C\nA ->|buys| D\nA ->|sells| E'), 760)
    expect(layout.legend).toEqual([{ text: 'buys', style: 1 }])
    expect(layout.edges.map((e) => [e.style, !!e.label])).toEqual([[1, false], [1, false], [1, false], [undefined, true]])
  })

  test('long names take two lines before they are cut', () => {
    expect(wrapName('Add to round score', 12)).toEqual({ lines: ['Add to round', 'score'], cut: false })
    expect(wrapName('Demon-touched', 8)).toEqual({ lines: ['Demon-', 'touched'], cut: false })
    expect(wrapName('Supercalifragilistic expialidocious', 10)).toEqual({ lines: ['Supercalif', 'ragilisti…'], cut: true })
    const box = layoutFlow(parseFlow('Add the dice to the round score -> B'), 260).boxes[0]!
    expect(box.lines.length).toBe(2)
    expect(box.height).toBeGreaterThan(34)
  })

  test('the other direction, then a list, when there is no room', () => {
    const wide = 'A -> B\nA -> C\nA -> D\nA -> E\nA -> F'
    expect(layoutFlow(parseFlow(wide), 760).direction).toBe('down')
    expect(layoutFlow(parseFlow(wide), 330).direction).toBe('right')
    expect(layoutFlow(parseFlow(wide), 120).list).toBe(true)
    expect(layoutFlow(parseFlow('A\nB\nC\nD'), 120).list).toBe(false)
  })

  test('a moved box goes where it was put, and still overlaps nothing', () => {
    const flow = parseFlow('A -> B\nA -> C')
    const moved = layoutFlow(flow, 600, { B: 0.9, C: 0.1 })
    const at = new Map(moved.boxes.map((b) => [b.name, b.x]))
    expect(at.get('C')!).toBeLessThan(at.get('B')!)
    expect(at.get('B')!).toBeGreaterThan(400)
    expect(through(moved)).toEqual([])
  })

  test('a box on the main path can be moved off it', () => {
    const flow = parseFlow(ONE_ROUND)
    const x = (pins: Record<string, number>) => layoutFlow(flow, 760, pins).boxes.find((b) => b.name === 'Add to score')!.x
    expect(x({ 'Add to score': 0.9 })).toBeGreaterThan(x({}) + 100)
    expect(through(layoutFlow(flow, 760, { 'Add to score': 0.9 }))).toEqual([])
  })

  test('positions keep their order, their gaps and the ends', () => {
    expect(spaced([50, 50], [1, 1], [20, 20], 0, 100)).toEqual([40, 60])
    expect(spaced([0, 100], [1, 1], [20, 20], 0, 100)).toEqual([10, 90])
    expect(spaced([90, 95, 99], [1, 1, 1], [20, 20, 20], 0, 100)).toEqual([50, 70, 90])
  })
})
