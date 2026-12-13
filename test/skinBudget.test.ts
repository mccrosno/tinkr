// Budget accounting (docs/design/skins-3.1.0.md §5): timings per skin, target and kind, p95,
// the hard limit, and the bench the dev hook runs in each engine (here only its shape: happy-dom
// has no style or layout engine, so its numbers aren't the ones that count).

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { HARD_LIMIT_MS, SkinTimings } from '../src/kit/skin/budget'
import { benchTable, runBench } from '../src/kit/skin/bench'
import { installDom } from './dom'

const ROOT = join(import.meta.dir, '..', 'examples', 'themes', 'orrery')
const files: Record<string, string> = {}
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path)
    else files[relative(ROOT, path).replaceAll('\\', '/')] = readFileSync(path, 'utf8')
  }
}
walk(ROOT)

let dom: ReturnType<typeof installDom>
beforeAll(() => void (dom = installDom()))
afterAll(() => dom.uninstall())

describe('timings', () => {
  test('p50, p95 and max per skin, target and kind; over the hard limit is reported', () => {
    const t = new SkinTimings()
    for (let i = 1; i <= 100; i++) expect(t.record('orrery.ring', 'tk-segmented', 'update', i / 100)).toBe(false)
    expect(t.record('orrery.ring', 'tk-segmented', 'mount', HARD_LIMIT_MS + 1)).toBe(true)
    const update = t.stats().find((s) => s.kind === 'update')!
    expect(update).toMatchObject({ skin: 'orrery.ring', target: 'tk-segmented', count: 100, max: 1 })
    expect(update.p50).toBeCloseTo(0.51)
    expect(update.p95).toBeCloseTo(0.96)
  })
  test('keeps the last 200 calls', () => {
    const t = new SkinTimings()
    for (let i = 0; i < 450; i++) t.record('s', 't', 'update', i)
    const s = t.stats()[0]!
    expect(s.count).toBe(200)
    expect(s.max).toBe(449)
  })
})

describe('the bench', () => {
  test('measures every budget it can, for Tinkr\'s skins and Orrery\'s', () => {
    const rows = runBench(files, { n: 5 })
    const ops = rows.map((r) => r.op)
    for (const op of ['compile ring.html (per 10k chars)', 'mount tk-segmented (default)', 'patch tk-segmented (orrery.ring)', 'mount view:titlebar (orrery.horizon)', 'patch view:titlebar (default)', 'structural check view:titlebar (orrery.horizon)', 'patch view:titlebar text-only (default)']) {
      expect(ops).toContain(op)
    }
    expect(rows.every((r) => r.n > 0 && r.p95 >= 0)).toBe(true)
    expect(benchTable(rows)).toContain('| Operation | Budget (ms) |')
    expect(document.body.children.length).toBe(0)
  })
})
