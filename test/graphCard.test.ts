import { describe, expect, test } from 'bun:test'
import { GRAPH_LIMITS, labelRect, layoutGraph, parseGraph, segmentHits, type GraphLayout } from '../src/chat/blocks/graphLayout'

const SERVICES = `Web app -> API: HTTPS
Mobile app -> API: HTTPS
API -> Database: reads
API -> Cache
API -> Queue: jobs
Queue -> Worker
Worker -> Database: writes
Worker -> Email service
Admin -- Database
Metrics`

const GRAPHS: Record<string, string> = {
  services: SERVICES,
  ring: 'A -- B -- C -- D -- E -- F -- A',
  star: 'Hub -- one\nHub -- two\nHub -- three\nHub -- four\nHub -- five\nHub -- six\nHub -- seven',
  tree: 'root -> left -> a\nleft -> b\nroot -> right -> c\nright -> d',
  parts: 'A -> B\nC -> D -> E\nF\nG\nA long name for one lonely node',
  complete: 'A -- B\nA -- C\nA -- D\nA -- E\nB -- C\nB -- D\nB -- E\nC -- D\nC -- E\nD -- E',
  mesh: 'a -> b -> c -> d\ne -> f -> g -> h\na -> e\nb -> f\nc -> g\nd -> h',
}
const WIDTHS = [250, 400, 760]

type Rect = { left: number; right: number; top: number; bottom: number }
const overlap = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
const boxes = (l: GraphLayout) => l.nodes.map((n) => ({ name: n.name, left: n.x - n.width / 2, right: n.x + n.width / 2, top: n.y - n.height / 2, bottom: n.y + n.height / 2 }))

describe('graph format', () => {
  test('arrows, plain links, chains, labels and lone names', () => {
    const graph = parseGraph('A -> B: calls -> C\nC -- D: shares\n\nE\nlocalhost:80 <-> B\n--verbose')
    expect(graph.nodes).toEqual(['A', 'B', 'C', 'D', 'E', 'localhost:80', '--verbose'])
    expect(graph.links).toEqual([
      { from: 'A', to: 'B', arrows: 'to', label: 'calls' },
      { from: 'B', to: 'C', arrows: 'to' },
      { from: 'C', to: 'D', arrows: 'none', label: 'shares' },
      { from: 'localhost:80', to: 'B', arrows: 'both' },
    ])
  })

  test('the same pair twice is one line, unless they say different things', () => {
    expect(parseGraph('A -> B\nB -> A').links).toEqual([{ from: 'A', to: 'B', arrows: 'both' }])
    expect(parseGraph('A -- B\nB -> A: owns').links).toEqual([{ from: 'B', to: 'A', arrows: 'to', label: 'owns' }])
    expect(parseGraph('A -> B: asks\nB -> A: answers\nA -> B: asks').links).toHaveLength(2)
    expect(parseGraph('A -> A\nA -> B').links).toHaveLength(1)
  })

  test('mistakes and limits say what is wrong', () => {
    expect(() => parseGraph('')).toThrow('no nodes')
    expect(() => parseGraph('A ->')).toThrow('nothing on one side')
    expect(() => parseGraph('A -- ')).toThrow('nothing on one side')
    expect(() => parseGraph(Array.from({ length: GRAPH_LIMITS.nodes + 1 }, (_, i) => `n${i}`).join('\n'))).toThrow(`at most ${GRAPH_LIMITS.nodes} nodes`)
    const many = Array.from({ length: 12 }, (_, a) => Array.from({ length: a }, (_, b) => `n${a} -- n${b}`)).flat()
    expect(() => parseGraph(many.join('\n'))).toThrow(`at most ${GRAPH_LIMITS.links} links`)
    expect(() => parseGraph('x'.repeat(GRAPH_LIMITS.name + 1))).toThrow('too long')
  })
})

describe('graph layout', () => {
  for (const [name, source] of Object.entries(GRAPHS)) {
    test(`${name}: nothing overlaps or sticks out, and labels cover nothing`, () => {
      const graph = parseGraph(source)
      for (const width of WIDTHS) {
        const layout = layoutGraph(graph, width)
        const all = boxes(layout)
        expect(all.map((b) => b.name)).toEqual(graph.nodes)
        all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(false)))
        for (const b of all) {
          expect(b.left).toBeGreaterThanOrEqual(0)
          expect(b.top).toBeGreaterThanOrEqual(0)
          expect(b.right).toBeLessThanOrEqual(width)
          expect(b.bottom).toBeLessThanOrEqual(layout.height)
        }
        expect(layout.list).toBe(false)
        for (const edge of layout.edges) {
          for (const box of all.filter((b) => b.name !== edge.from && b.name !== edge.to)) {
            edge.points.slice(1).forEach((p, i) => expect(segmentHits(edge.points[i]!, p, box)).toBe(false))
          }
        }
        const labels = layout.edges.filter((e) => e.at).map((e) => labelRect(e.label!, e.at!))
        labels.forEach((a, i) => {
          for (const b of [...labels.slice(i + 1), ...all]) expect(overlap(a, b)).toBe(false)
        })
      }
    })
  }

  test('the same text gives the same picture', async () => {
    for (const source of Object.values(GRAPHS)) {
      const first = layoutGraph(parseGraph(source), 640)
      // A module of its own, so nothing is remembered from the first time.
      const fresh = await import(`../src/chat/blocks/graphLayout?again=${source.length}`)
      expect(fresh.layoutGraph(fresh.parseGraph(source), 640)).toEqual(first)
    }
  })

  test('what can be drawn without crossings is', () => {
    for (const name of ['ring', 'star', 'tree', 'parts', 'mesh', 'services']) {
      for (const width of [400, 760]) expect([name, width, layoutGraph(parseGraph(GRAPHS[name]!), width).bridges.length]).toEqual([name, width, 0])
    }
  })

  test('every label has a place where there is room', () => {
    const layout = layoutGraph(parseGraph(SERVICES), 760)
    expect(layout.edges.filter((e) => e.label && !e.at)).toEqual([])
  })

  test('a narrow card stands the diagram upright', () => {
    const graph = parseGraph(SERVICES)
    const [narrow, wide] = [layoutGraph(graph, 250), layoutGraph(graph, 760)]
    expect(narrow.width).toBe(250)
    expect(narrow.height).toBeGreaterThan(wide.height)
  })

  test('a label used three times becomes a line style', () => {
    const layout = layoutGraph(parseGraph('A -> B: uses\nA -> C: uses\nA -> D: uses'), 600)
    expect(layout.legend).toEqual([{ text: 'uses', style: 1 }])
    expect(layout.edges.every((e) => e.style === 1 && !e.at)).toBe(true)
  })

  test('a moved node stays put, unless another is there', () => {
    const graph = parseGraph('A -- B')
    const plain = layoutGraph(graph, 600)
    const moved = layoutGraph(graph, 600, { pins: { A: [0.1, 200] } })
    expect([moved.nodes[0]!.x, moved.nodes[0]!.y]).toEqual([60, 200])
    expect(moved.nodes[1]).toEqual(plain.nodes[1]!)
    const onto = plain.nodes[1]!
    expect(layoutGraph(graph, 600, { pins: { A: [onto.x / 600, onto.y] } }).nodes[0]).toEqual(plain.nodes[0]!)
  })

  test('the biggest graph allowed is laid out quickly and without overlaps', () => {
    const source = Array.from({ length: 29 }, (_, i) => `service ${i + 1} -> service ${Math.floor(i / 3)}`).concat('service 4 -- service 9', 'service 12 -- service 20').join('\n')
    const started = performance.now()
    const layout = layoutGraph(parseGraph(source), 760)
    expect(performance.now() - started).toBeLessThan(4000)
    const all = boxes(layout)
    all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(false)))
    expect(layout.list).toBe(false)
  })
})
