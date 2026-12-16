// The readability rules for diagrams (section 7 of docs/card-templates.md), measured.

import { describe, expect, test } from 'bun:test'
import { flowLook, labelRect, layoutFlow, mergePairs, spaced, splitLabel, wrapName, type FlowLayout, type PlacedEdge } from '../src/chat/blocks/flowLayout'
import { parseFlow } from '../src/chat/blocks/flowModel'

/** The diagrams from Atlas that came out tangled. */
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

/** Groups, decisions with loops back to a side, a two-way pair, and a group that comes round twice. */
const ORDER = `group: Customer | Place order | Pay | Receive package | Review the order
group: Shop | Validate cart | Stock available? | Apply discount code | Send confirmation email
group: Payments | Charge card | Payment gateway | Payment approved? | Refund
group: Warehouse | Pick and pack | Ship
start: Place order
end: Review the order
decision: Stock available?
decision: Payment approved?
Place order -> Validate cart -> Stock available?
Stock available? ->|yes| Apply discount code
Stock available? ->|no, offer a back-order and tell them| Place order
Apply discount code -> Pay -> Charge card
Charge card ->|request| Payment gateway
Payment gateway ->|response| Charge card
Charge card -> Payment approved?
Payment approved? ->|yes| Send confirmation email
Payment approved? ->|no, ask for another card| Pay
Send confirmation email -> Pick and pack -> Ship
Ship ->|tracking number sent by email| Receive package
Receive package -> Review the order
Receive package ->|damaged| Refund
Refund ->|money back in 3 days| Review the order`

/** A long chain with two side steps and a retry: tall enough to be cut into columns. */
const LONG = `${Array.from({ length: 14 }, (_, i) => `Step ${i + 1}`).join(' -> ')}
Step 3 -> Side a -> Step 6
Step 9 ->|retry| Step 7
Step 11 -> Side b -> Step 13`

const FIXTURES = {
  'an order with groups, loops and a two-way pair': ORDER,
  'a long chain in columns': LONG,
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
      // A slanted line is neither a run along nor across; it is checked on its own.
      if (!flat && Math.abs(x - x0) >= 0.5) return []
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
  const rects = layout.edges.flatMap((e, edge) => (e.label ? [{ name: `${e.from}>${e.to}`, edge, ...labelRect(e.text!, e.label) }] : []))
  const boxes = layout.boxes.map((b) => ({ name: b.name, left: b.x - b.width / 2, right: b.x + b.width / 2, top: b.y - b.height / 2, bottom: b.y + b.height / 2 }))
  // A label sits on its own line, so only the other lines count.
  const lines = runs(layout).map((r) => ({ name: 'a line', edge: r.edge, left: r.flat ? r.low : r.at, right: r.flat ? r.high : r.at, top: r.flat ? r.at : r.low, bottom: r.flat ? r.at : r.high }))
  return rects.flatMap((a, i) =>
    [...boxes, ...lines.filter((l) => l.edge !== a.edge), ...rects.slice(i + 1)].filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).map((b) => `${a.name} over ${b.name}`),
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
          // A frame holds its own group's boxes only.
          const groups = parseFlow(`direction: ${direction}\n${source}`).groups
          for (const frame of layout.frames) {
            const members = groups[frame.group]!.members
            const held = layout.boxes.filter((b) => !b.jump && !members.includes(b.name) && b.x + b.width / 2 > frame.x && b.x - b.width / 2 < frame.x + frame.width && b.y + b.height / 2 > frame.y && b.y - b.height / 2 < frame.y + frame.height)
            expect(held.map((b) => b.name)).toEqual([])
          }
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

  test('a tall chart is cut into columns where the card has the width, and a line between them ends at a marker', () => {
    const long = parseFlow(LONG)
    const single = layoutFlow(long, 740, {}, false, false)
    const columns = layoutFlow(long, 740, {}, true, false)
    expect(single.height).toBeGreaterThan(800)
    expect(columns.height).toBeLessThan(single.height * 0.72)
    expect(columns.width).toBeLessThanOrEqual(740)
    // Two columns side by side: boxes sit in two bands of x.
    const left = columns.boxes.filter((b) => b.x < 370)
    const right = columns.boxes.filter((b) => b.x >= 370)
    expect(left.length).toBeGreaterThan(0)
    expect(right.length).toBeGreaterThan(0)
    // The line that crosses ends at a marker that names the box it carries on at.
    const marker = columns.boxes.find((b) => b.jump)!
    expect(marker.lines[0]).toBe(`→ ${marker.jump}`)
    const into = columns.edges.find((e) => e.into === `→ ${marker.jump}`)!
    expect(into.to).toBe(marker.jump!)
    // Every box of the chart is still there once.
    expect(columns.boxes.filter((b) => !b.jump).map((b) => b.name).sort()).toEqual(single.boxes.filter((b) => !b.jump).map((b) => b.name).sort())
    // Narrow cards stay a single column.
    expect(layoutFlow(long, 400).boxes.every((b) => b.x < 400)).toBe(true)
  })

  test('the main path is one straight line down', () => {
    const layout = layoutFlow(parseFlow(FULL_LOOP), 760, {}, false, false)
    const x = new Map(layout.boxes.map((b) => [b.name, b.x]))
    const spine = ['New run', 'Round start', 'Demon round?', 'Roll 5 dice', 'Quota met?', 'Round 30?', 'Earn Offerings', 'Shop', 'Next round']
    expect(new Set(spine.map((n) => x.get(n))).size).toBe(1)
    expect(x.get('Run lost')!).toBeGreaterThan(x.get('New run')!)
    expect(layout.edges.filter((e) => e.main).every((e) => e.points.length === 2)).toBe(true)
    expect(layout.frames.length).toBe(2)
  })

  test('a line across most of the chart becomes a marker naming where it goes', () => {
    const layout = layoutFlow(parseFlow(FULL_LOOP), 760, {}, false, false)
    expect(layout.boxes.filter((b) => b.jump).map((b) => b.lines[0])).toEqual(['↻ Round start'])
    expect(layout.edges.find((e) => e.into)).toMatchObject({ from: 'Next round', to: 'Round start' })
    const tallest = Math.max(...layout.edges.flatMap((e) => e.points.slice(1).map(([, y], i) => Math.abs(y - e.points[i]![1]))))
    expect(tallest).toBeLessThan(layout.height / 3)
  })

  test("a decision's branch leaves from its side and turns once, with its answer in words", () => {
    const layout = layoutFlow(parseFlow(ONE_ROUND), 760, {}, true, false)
    const box = layout.boxes.find((b) => b.name === 'Quota met?')!
    const side = layout.edges.find((e) => e.from === 'Quota met?' && !e.main)!
    expect(side.points[0]).toEqual([box.x + box.width / 2, box.y])
    expect(side.points.length).toBe(3)
    expect(layout.legend).toEqual([])
  })

  test('a loop back leaves its decision by the side and comes into the box it returns to by the side', () => {
    const layout = layoutFlow(parseFlow(ORDER), 760)
    const box = (name: string) => layout.boxes.find((b) => b.name === name)!
    const loop = layout.edges.find((e) => e.from === 'Payment approved?' && e.to === 'Pay')!
    const [from, to] = [box('Payment approved?'), box('Pay')]
    const [start, end] = [loop.points[0]!, loop.points.at(-1)!]
    // Out of one of the diamond's side corners, level with its middle; into a side edge of Pay, level with its middle.
    expect(Math.min(Math.abs(start[0] - (from.x - from.width / 2)), Math.abs(start[0] - (from.x + from.width / 2)))).toBeLessThan(0.5)
    expect(start[1]).toBeCloseTo(from.y, 0)
    expect(Math.min(Math.abs(end[0] - (to.x - to.width / 2)), Math.abs(end[0] - (to.x + to.width / 2)))).toBeLessThan(0.5)
    expect(end[1]).toBeCloseTo(to.y, 0)
  })

  test('a line coming down from beside a box comes in at its side, level with its middle', () => {
    const layout = layoutFlow(parseFlow(LONG), 740, {}, false)
    for (const [from, to] of [['Side a', 'Step 6'], ['Side b', 'Step 13']] as const) {
      const target = layout.boxes.find((b) => b.name === to)!
      const edge = layout.edges.find((e) => e.from === from && e.to === to)!
      const [last, before] = [edge.points.at(-1)!, edge.points.at(-2)!]
      expect(last[0]).toBeCloseTo(target.x + target.width / 2, 0)
      expect(last[1]).toBeCloseTo(target.y, 0)
      // The last stretch runs across, and the one before it straight down.
      expect(before[1]).toBeCloseTo(last[1], 0)
      expect(before[0]).toBeGreaterThan(last[0])
    }
  })

  test('a retry loop between two plain steps leaves and enters by their sides, in three runs', () => {
    const layout = layoutFlow(parseFlow(LONG), 740, {}, false)
    const [from, to] = [layout.boxes.find((b) => b.name === 'Step 9')!, layout.boxes.find((b) => b.name === 'Step 7')!]
    const loop = layout.edges.find((e) => e.from === 'Step 9' && e.to === 'Step 7')!
    expect(loop.points[0]![0]).toBeCloseTo(from.x - from.width / 2, 0)
    expect(loop.points[0]![1]).toBeCloseTo(from.y, 0)
    expect(loop.points.at(-1)![0]).toBeCloseTo(to.x - to.width / 2, 0)
    expect(loop.points.at(-1)![1]).toBeCloseTo(to.y, 0)
    // Out, up, in: two turns.
    expect(loop.points.length).toBe(4)
  })

  test('few lines cross', () => {
    expect(crossings(layoutFlow(parseFlow(SHORT_LOOP), 760))).toBeLessThanOrEqual(1)
    expect(crossings(layoutFlow(parseFlow(ONE_ROUND), 760))).toBeLessThanOrEqual(1)
    expect(crossings(layoutFlow(parseFlow(FULL_LOOP), 760))).toBeLessThanOrEqual(3)
  })

  test('lines that must cross between two ranks slant, with a straight stretch at each end for the arrowhead', () => {
    const knot = layoutFlow(parseFlow('A -> C\nA -> D\nB -> C\nB -> D'), 400)
    const line = (from: string, to: string) => knot.edges.find((e) => e.from === from && e.to === to)!
    for (const [from, to] of [['A', 'D'], ['B', 'C']] as const) expect(line(from, to).path).toMatch(/^M[\d. ]+V[\d. ]+L.*V[\d. ]+$/)
    // Where the two cross, one is broken with a flat tick each side and the other passes whole.
    const moves = [line('A', 'D'), line('B', 'C')].map((e) => (e.path.match(/M/g) ?? []).length)
    expect(moves.sort()).toEqual([1, 4])
    for (const [from, to] of [['A', 'C'], ['B', 'D']] as const) expect(line(from, to).path).not.toContain('L')
    // Lines from different boxes never arrive at the same point.
    for (const target of ['C', 'D']) {
      const ends = knot.edges.filter((e) => e.to === target).map((e) => e.points.at(-1)![0])
      expect(new Set(ends).size).toBe(ends.length)
    }
  })

  test('a crossing is drawn the way the setting says', () => {
    const before = flowLook.crossing
    const paths = (crossing: typeof before) => {
      flowLook.crossing = crossing
      return layoutFlow(parseFlow('A -> B -> C -> D\nA -> F\nE -> C\nB -> F'), 600).edges.map((e) => e.path)
    }
    try {
      // The default breaks the crossed line with a flat tick each side: extra moves, no arcs.
      expect(before).toBe('break')
      const broken = paths('break')
      expect(broken.some((p) => (p.match(/M/g) ?? []).length > 1)).toBe(true)
      expect(broken.some((p) => p.includes('A4 4'))).toBe(false)
      expect(paths('hop').some((p) => p.includes('A4 4'))).toBe(true)
      const square = paths('square')
      expect(square.some((p) => p.includes('L'))).toBe(true)
      expect(square.some((p) => p.includes('A4 4'))).toBe(false)
      // Plain: nothing but the line itself.
      expect(paths('plain').every((p) => !p.includes('A') && !p.includes('L') && (p.match(/M/g) ?? []).length === 1)).toBe(true)
    } finally {
      flowLook.crossing = before
    }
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

describe('boxes that point at each other', () => {
  const pair = 'Client ->|request| Server\nServer ->|response| Client\nServer ->|write| Database'

  test('become one line that points both ways, with both words on it', () => {
    const merged = mergePairs(parseFlow(pair))
    expect(merged.links).toEqual([
      { from: 'Client', to: 'Server', both: true, label: 'request / response' },
      { from: 'Server', to: 'Database', label: 'write' },
    ])
  })

  test('keep the line going down the rows, whichever way round they were written', () => {
    const merged = mergePairs(parseFlow('Server ->|response| Client\nClient ->|request| Server'))
    expect(merged.links).toHaveLength(1)
    expect(merged.links[0]).toMatchObject({ both: true })
    const rank = (n: string) => merged.rows.findIndex((r) => r.includes(n))
    expect(rank(merged.links[0]!.to)).toBeGreaterThanOrEqual(rank(merged.links[0]!.from))
  })

  test('a same word on both is written once, and a diagram without pairs is left as it was', () => {
    expect(mergePairs(parseFlow('A ->|sync| B\nB ->|sync| A')).links[0]!.label).toBe('sync')
    const plain = parseFlow('A -> B -> C')
    expect(mergePairs(plain)).toBe(plain)
  })

  test('are drawn with an arrowhead at each end, and nothing else gets one', () => {
    const layout = layoutFlow(parseFlow(pair), 600)
    const both = layout.edges.find((e) => e.from === 'Client')!
    expect(both.both).toBe(true)
    expect(both.tail).toBeTruthy()
    expect(both.text).toBe('request / response')
    expect(layout.edges.filter((e) => e.tail)).toHaveLength(1)
    expect(layout.edges).toHaveLength(2)
  })
})

/** Corners a line turns: a line of two points has none, each further point is one more. */
const turns = (e: PlacedEdge) => Math.max(0, e.points.length - 2)

describe('free placement', () => {
  test('a big chart is placed freely: much shorter than rows, with every line clean', () => {
    for (const [source, width, most] of [[ONE_ROUND, 760, 300], [ORDER, 760, 760]] as const) {
      const free = layoutFlow(parseFlow(source), width, {}, false, true)
      const layered = layoutFlow(parseFlow(source), width, {}, false, false)
      expect(free.height).toBeLessThan(most)
      expect(free.height).toBeLessThan(layered.height)
      expect(through(free)).toEqual([])
      expect(shared(free)).toEqual([])
      expect(free.width).toBeLessThanOrEqual(width + 0.5)
      // Nothing is cut off, and every box is inside the card.
      for (const b of free.boxes) {
        expect(b.cut).toBe(false)
        expect(b.x - b.width / 2).toBeGreaterThanOrEqual(0)
        expect(b.x + b.width / 2).toBeLessThanOrEqual(width + 0.5)
      }
    }
  })

  test('a loop in a free chart leaves a decision by a side corner and enters its target by a side, level with the middle', () => {
    const layout = layoutFlow(parseFlow(ORDER), 760, {}, false, true)
    const loop = layout.edges.find((e) => e.from === 'Payment approved?' && e.to === 'Pay')!
    const [from, to] = [layout.boxes.find((b) => b.name === "Payment approved?")!, layout.boxes.find((b) => b.name === "Pay")!]
    const [start, end] = [loop.points[0]!, loop.points.at(-1)!]
    expect(Math.min(Math.abs(start[0] - (from.x - from.width / 2)), Math.abs(start[0] - (from.x + from.width / 2)))).toBeLessThan(0.5)
    expect(start[1]).toBeCloseTo(from.y, 0)
    expect(Math.min(Math.abs(end[0] - (to.x - to.width / 2)), Math.abs(end[0] - (to.x + to.width / 2)))).toBeLessThan(0.5)
    expect(end[1]).toBeCloseTo(to.y, 0)
  })
})

describe('routes', () => {
  const BOX_HEIGHT = 34
  const box = (layout: FlowLayout, name: string) => layout.boxes.find((b) => b.name === name)!
  const edge = (layout: FlowLayout, from: string, to: string) => layout.edges.find((e) => e.from === from && e.to === to)!

  test('a line from a box beside its target drops down its own column and turns once, into the side', () => {
    const layout = layoutFlow(parseFlow(LONG), 740, {}, false)
    for (const [from, to] of [['Side a', 'Step 6'], ['Side b', 'Step 13']] as const) expect(turns(edge(layout, from, to))).toBe(1)
  })

  test('a decision leaves a branch by its corner with one turn, where its target is beside it', () => {
    const layout = layoutFlow(parseFlow(ONE_ROUND), 760, {}, true, false)
    expect(turns(edge(layout, 'Quota met?', 'Round won'))).toBe(1)
    // And the loop from the next decision down goes round the outside of its target: out, along, in.
    expect(turns(edge(layout, 'Demon round?', 'Roll 5 dice'))).toBe(2)
  })

  test("a decision's loop back leaves by a corner, never by the top or the bottom point", () => {
    for (const source of [FULL_LOOP, ONE_ROUND, ORDER]) {
      const flow = parseFlow(source)
      const layout = layoutFlow(flow, 760, {}, false)
      for (const link of flow.links) {
        const from = box(layout, link.from)
        const to = layout.boxes.find((b) => b.name === link.to)
        if (from.shape !== 'decision' || !to || to.rank >= from.rank) continue
        const start = layout.edges.find((e) => e.from === link.from && e.to === link.to)!.points[0]!
        expect(Math.abs(start[0] - from.x)).toBeCloseTo(from.width / 2, 0)
        expect(start[1]).toBeCloseTo(from.y, 0)
      }
    }
  })

  test('a loop between two neighbouring ranks goes out, along and in by the sides, with two turns', () => {
    const layout = layoutFlow(parseFlow('Charge card -> Approved?\ndecision: Approved?\nApproved? ->|yes| Done\nApproved? ->|no, try another card| Charge card'), 700)
    const loop = edge(layout, 'Approved?', 'Charge card')
    const [from, to] = [box(layout, 'Approved?'), box(layout, 'Charge card')]
    expect(turns(loop)).toBe(2)
    expect(loop.points[0]![1]).toBeCloseTo(from.y, 0)
    expect(loop.points.at(-1)![1]).toBeCloseTo(to.y, 0)
    // The same side of both boxes: the loop runs up outside them.
    expect(Math.sign(loop.points[0]![0] - from.x)).toBe(Math.sign(loop.points.at(-1)![0] - to.x))
  })

  test('lines from different boxes never arrive at one point', () => {
    for (const source of Object.values(FIXTURES)) {
      for (const width of [400, 760, 1100]) {
        const layout = layoutFlow(parseFlow(source), width)
        if (layout.list) continue
        for (const [i, a] of layout.edges.entries()) {
          for (const b of layout.edges.slice(i + 1)) {
            if (a.to !== b.to || a.from === b.from) continue
            const [p, q] = [a.points.at(-1)!, b.points.at(-1)!]
            expect(Math.hypot(p[0] - q[0], p[1] - q[1])).toBeGreaterThan(3)
          }
        }
      }
    }
  })

  test('no route has more turns than it needs: a line between plain neighbours is straight or has two turns', () => {
    const layout = layoutFlow(parseFlow(LONG), 400, {}, false)
    for (const e of layout.edges) expect(turns(e)).toBeLessThanOrEqual(2)
  })

  test('a gap is only as tall as its routes need: room for words only where a labelled line has nothing longer to sit on', () => {
    const layout = layoutFlow(parseFlow(LONG), 400, {}, false)
    const step = (n: number) => box(layout, `Step ${n}`)
    // A plain hop between unlabelled steps is as short as an arrowhead allows.
    expect(step(2).y - step(1).y).toBe(BOX_HEIGHT + 32)
    // The retry loop rides a long run of its own, so the steps it passes need no more room either.
    expect(step(8).y - step(7).y).toBe(BOX_HEIGHT + 32)
    const labelled = layoutFlow(parseFlow('A ->|word| B\nB -> C'), 400, {}, false)
    expect(box(labelled, 'B').y - box(labelled, 'A').y).toBeGreaterThan(BOX_HEIGHT + 32)
  })

  test('boxes are not each a full gap below the last: the order flow fits well under what rows a full gap apart took', () => {
    const layout = layoutFlow(parseFlow(ORDER), 760, {}, false)
    // And the whole order flow fits in one column well under what rows a full gap apart took (1205).
    expect(layout.height).toBeLessThan(850)
    expect(through(layout)).toEqual([])
    expect(shared(layout)).toEqual([])
  })

  test('every way of drawing a crossing works on a slanted crossing too', () => {
    const before = flowLook.crossing
    const knot = (crossing: typeof before) => {
      flowLook.crossing = crossing
      return layoutFlow(parseFlow('A -> C\nA -> D\nB -> C\nB -> D'), 400).edges.find((e) => e.from === 'B' && e.to === 'C')!.path
    }
    try {
      const flat = (p: string) => p.replace(/\d+\.\d+/g, '0')
      // Plain: one unbroken stroke.
      expect((knot('plain').match(/M/g) ?? []).length).toBe(1)
      // Break: the line stops at a flat tick each side of the one that passes.
      const broken = knot('break')
      expect((broken.match(/M/g) ?? []).length).toBe(4)
      expect(broken).not.toContain('A')
      // Hop: a round arc over it.
      expect(knot('hop')).toMatch(/A\d/)
      // Square: a bump of its own, made of straight pieces.
      const square = knot('square')
      expect(square).not.toMatch(/A\d/)
      expect((square.match(/L/g) ?? []).length).toBeGreaterThan((flat(knot('plain')).match(/L/g) ?? []).length)
    } finally {
      flowLook.crossing = before
    }
  })
})

describe('long labels', () => {
  test('are broken in two at the space nearest the middle, and short ones are left whole', () => {
    expect(splitLabel('yes, up to three more times')).toEqual(['yes, up to three', 'more times'])
    expect(splitLabel('tool call / result')).toEqual(['tool call', '/ result'])
    expect(splitLabel('yes')).toBeNull()
    expect(splitLabel('averyveryverylonglabelwithnospace')).toBeNull()
  })

  test('a label measures as wide as its longest line and as tall as its lines', () => {
    const one = labelRect('yes, up to three more times', { x: 100, y: 50, anchor: 'middle' })
    const two = labelRect('yes, up to three more times', { x: 100, y: 50, anchor: 'middle', lines: ['yes, up to three', 'more times'] })
    expect(two.right - two.left).toBeLessThan(one.right - one.left)
    expect(two.bottom - two.top).toBeGreaterThan(one.bottom - one.top)
  })

  test('stay on their line when they only fit in two, and never over a box or another line', () => {
    const source = 'decision: Retries left?\nSubmit -> Retries left?\nRetries left? ->|yes, up to three more times| Wait\nRetries left? ->|no| Give up\nWait -> Submit'
    for (const width of [380, 520, 700]) {
      const layout = layoutFlow(parseFlow(source), width)
      if (layout.list) continue
      const long = layout.edges.find((e) => e.to === 'Wait')!
      expect(long.label).toBeDefined()
      if (long.label!.lines) expect(long.label!.lines.join(' ')).toBe(long.text!)
      expect(labelClashes(layout)).toEqual([])
    }
  })
})

describe('tall charts in columns and bands', () => {
  const SUPPORT = `group: Customer | Submit ticket | Reply with details | Confirm fix
group: Support | Triage | Known issue? | Send help article | Assign engineer | Ask for details
group: Engineering | Reproduce bug | Write fix | Code review | Ship fix
start: Submit ticket
end: Confirm fix
decision: Known issue?
decision: Code review
Submit ticket -> Triage -> Known issue?
Known issue? ->|yes| Send help article -> Confirm fix
Known issue? ->|no| Ask for details -> Reply with details -> Assign engineer
Assign engineer -> Reproduce bug -> Write fix -> Code review
Code review ->|approved| Ship fix -> Confirm fix
Code review ->|changes requested| Write fix`
  const CICD = `group: Developer | Push commit | Open pull request | Merge to main
group: CI | Run unit tests | Build image | Run integration tests | Tests green?
group: Release | Deploy to staging | Smoke test | Approve release | Deploy to production | Roll back
start: Push commit
end: Deploy to production
decision: Tests green?
Push commit -> Open pull request -> Run unit tests -> Build image -> Run integration tests -> Tests green?
Tests green? ->|yes| Merge to main
Tests green? ->|no, fix and push again| Push commit
Merge to main -> Deploy to staging -> Smoke test -> Approve release
Approve release -> Deploy to production
Smoke test ->|failed| Roll back
Deploy to production ->|errors spike| Roll back`

  const inside = (l: FlowLayout) => l.boxes.every((b) => b.x - b.width / 2 >= -0.5 && b.x + b.width / 2 <= l.width + 0.5 && b.y - b.height / 2 >= -0.5 && b.y + b.height / 2 <= l.height + 0.5)

  test('a cut that needs more room than the card has gives way to the next one', () => {
    const one = layoutFlow(parseFlow(SUPPORT), 900, {}, false)
    const cut = layoutFlow(parseFlow(SUPPORT), 900)
    expect(cut.height).toBeLessThan(one.height * 0.85)
    expect(cut.width).toBeLessThanOrEqual(900.5)
    expect(inside(cut)).toBe(true)
    expect(cut.boxes.filter((b) => b.cut && !b.jump)).toEqual([])
  })

  test('a long chart asked to run left to right is cut into bands when the card is too narrow', () => {
    const layout = layoutFlow(parseFlow(`direction: right\n${CICD}`), 900)
    expect(layout.direction).toBe('right')
    expect(layout.list).toBe(false)
    expect(layout.width).toBeLessThanOrEqual(900.5)
    expect(inside(layout)).toBe(true)
    // Every real box is drawn once, and a line that leaves a band ends at a marker naming where it goes on.
    const real = layout.boxes.filter((b) => !b.jump).map((b) => b.name).sort()
    expect(real).toEqual([...parseFlow(CICD).rows.flat()].sort())
    const markers = layout.boxes.filter((b) => b.jump)
    expect(markers.length).toBeGreaterThan(0)
    for (const e of layout.edges.filter((e) => e.into)) expect(markers.some((m) => m.jump === e.to)).toBe(true)
    // Bands run left to right: a box's neighbour along a line is to its right, within a band.
    const spans = layout.boxes.filter((b) => !b.jump)
    expect(Math.max(...spans.map((b) => b.y)) - Math.min(...spans.map((b) => b.y))).toBeGreaterThan(100)
  })

  test('left to right is given up for downwards when the bands would be much taller', () => {
    const down = layoutFlow(parseFlow(SUPPORT), 740)
    const right = layoutFlow(parseFlow(`direction: right\n${SUPPORT}`), 740)
    expect(right.height).toBeLessThanOrEqual(down.height * 1.15 + 1)
  })
})
