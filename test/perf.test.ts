import { beforeEach, describe, expect, test } from 'bun:test'
import { SLOW_MS, createPerf, forgetPerf, perfLines, perfOf, recordPerf } from '../src/plugins/perf'

describe('api.perf', () => {
  let now = 0
  const clock = () => now
  let warnings: string[] = []
  let disposed = false
  const make = () => createPerf('p', (m) => warnings.push(m), () => disposed, clock)
  beforeEach(() => {
    forgetPerf('p')
    now = 0
    warnings = []
    disposed = false
  })

  test('measure times a call, returns its result and counts', () => {
    const perf = make()
    const out = perf.measure('draw', () => {
      now += 4
      return 'x'
    })
    perf.measure('draw', () => (now += 8))
    expect(out).toBe('x')
    const [e] = perfOf('p')
    expect(e).toMatchObject({ label: 'draw', calls: 2, totalMs: 12, maxMs: 8, lastMs: 8 })
  })
  test('a throwing call is still counted and still throws', () => {
    const perf = make()
    expect(() => perf.measure('boom', () => { now += 2; throw new Error('x') })).toThrow('x')
    expect(perfOf('p')[0]!.calls).toBe(1)
  })
  test('an async call is timed until it settles', async () => {
    const perf = make()
    const p = perf.measure('load', async () => {
      await Promise.resolve()
      return 1
    })
    now += 30
    expect(await p).toBe(1)
    await Promise.resolve()
    expect(perfOf('p')[0]!.calls).toBe(1)
  })
  test('a slow call warns once per label', () => {
    const perf = make()
    perf.measure('slow', () => (now += SLOW_MS + 1))
    perf.measure('slow', () => (now += SLOW_MS + 1))
    expect(warnings.length).toBe(1)
    expect(warnings[0]).toContain('"slow"')
  })
  test('start/stop works and stops once', () => {
    const perf = make()
    const stop = perf.start('x')
    now += 5
    stop()
    stop()
    expect(perfOf('p')[0]!.calls).toBe(1)
  })
  test('nothing is recorded after unload, and bad labels throw', () => {
    const perf = make()
    disposed = true
    perf.measure('late', () => 1)
    expect(perfOf('p')).toEqual([])
    expect(() => perf.measure('', () => 1)).toThrow()
  })
  test('too many labels are pooled; lines are readable', () => {
    const perf = make()
    for (let i = 0; i < 120; i++) perf.measure(`l${i}`, () => (now += 1))
    expect(perfOf('p').length).toBe(101)
    expect(perfOf('p').some((e) => e.label === '(other labels)')).toBe(true)
    expect(perfLines('p')[0]).toContain('api.perf')
    forgetPerf('p')
    expect(perfLines('p')).toEqual([])
  })
  test('the host can record under a plugin, and it shows in the lines', () => {
    recordPerf('p', 'panel:p.main', 12)
    recordPerf('p', 'panel:p.main', 4)
    recordPerf('p', 'bad', -1)
    recordPerf('p', 'bad', NaN)
    expect(perfOf('p').map((e) => [e.label, e.calls])).toEqual([['panel:p.main', 2]])
    expect(perfLines('p').join('\n')).toContain('panel:p.main: 2 calls')
  })
})
