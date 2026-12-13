import { beforeEach, describe, expect, test } from 'bun:test'
import { MAX_WAIT_MS, QUIET_MS, createStore, type Backend } from '../src/plugins/settingsStore'

class Fake implements Backend {
  data: Record<string, unknown> = {}
  writes: unknown[] = []
  warnings: string[] = []
  clock = 0
  timers: { id: number; at: number; fn: () => void }[] = []
  externals: (() => void)[] = []
  next = 1
  read = (k: string) => this.data[k]
  async write(k: string, v: unknown) {
    this.writes.push(structuredClone(v))
    this.data[k] = v
  }
  onExternal(_k: string, fn: () => void) {
    this.externals.push(fn)
    return { dispose: () => void (this.externals = this.externals.filter((f) => f !== fn)) }
  }
  setTimer = (fn: () => void, ms: number) => {
    const t = { id: this.next++, at: this.clock + ms, fn }
    this.timers.push(t)
    return t.id
  }
  clearTimer = (id: unknown) => void (this.timers = this.timers.filter((t) => t.id !== id))
  now = () => this.clock
  warn = (m: string) => void this.warnings.push(m)
  /** Move time on, running timers that fall due. */
  advance(ms: number) {
    const end = this.clock + ms
    for (;;) {
      const due = this.timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0]
      if (!due) break
      this.timers = this.timers.filter((t) => t !== due)
      this.clock = due.at
      due.fn()
    }
    this.clock = end
  }
}

describe('settings.store', () => {
  let b: Fake
  beforeEach(() => void (b = new Fake()))

  test('starts from the defaults, with what was saved over them', () => {
    b.data.k = { size: 3, extra: 1 }
    const s = createStore<Record<string, unknown>>('k', { size: 1, name: 'x' }, b)
    expect(s.get()).toEqual({ size: 3, name: 'x', extra: 1 })
  })
  test('many quick changes make one write after the quiet time', async () => {
    const s = createStore('k', { n: 0 }, b)
    for (let i = 1; i <= 20; i++) {
      s.set({ n: i })
      b.advance(50)
    }
    expect(b.writes.length).toBe(0)
    b.advance(QUIET_MS)
    await s.flush()
    expect(b.writes).toEqual([{ n: 20 }])
  })
  test('constant changes still get saved within the maximum wait', async () => {
    const s = createStore('k', { n: 0 }, b)
    let firstWriteAt = -1
    for (let i = 1; i <= 15; i++) {
      s.set({ n: i })
      b.advance(QUIET_MS - 50)
      await Promise.resolve()
      await Promise.resolve()
      if (firstWriteAt < 0 && b.writes.length) firstWriteAt = b.clock
    }
    expect(firstWriteAt).toBeGreaterThan(0)
    expect(firstWriteAt).toBeLessThanOrEqual(MAX_WAIT_MS + QUIET_MS)
  })
  test('listeners hear a change at once, with the keys; no-ops are silent', () => {
    const s = createStore('k', { a: 1, b: [1] }, b)
    const heard: string[][] = []
    s.onDidChange((_v, changed) => heard.push(changed))
    s.set({ a: 1 })
    s.set({ b: [1] })
    s.set({ a: 2, b: [1, 2] })
    expect(heard).toEqual([['a', 'b']])
  })
  test('flush writes now and a second flush has nothing to do', async () => {
    const s = createStore('k', { a: 1 }, b)
    s.set({ a: 2 })
    await s.flush()
    await s.flush()
    expect(b.writes).toEqual([{ a: 2 }])
  })
  test('reset goes back to the defaults', async () => {
    const s = createStore('k', { a: 1 }, b)
    s.set({ a: 5 })
    s.reset()
    expect(s.get()).toEqual({ a: 1 })
    await s.flush()
    expect(b.writes.at(-1)).toEqual({ a: 1 })
  })
  test('an outside change replaces the value and is heard; our own write coming back is not', async () => {
    const s = createStore('k', { a: 1 }, b)
    const heard: string[][] = []
    s.onDidChange((_v, c) => heard.push(c))
    b.data.k = { a: 9 }
    for (const f of b.externals) f()
    expect(s.get().a).toBe(9)
    expect(heard).toEqual([['a']])
    s.set({ a: 10 })
    await s.flush()
    for (const f of b.externals) f()
    expect(heard).toEqual([['a'], ['a']])
  })
  test('unsaved local changes are not overwritten by an outside change', () => {
    const s = createStore('k', { a: 1 }, b)
    s.set({ a: 2 })
    b.data.k = { a: 7 }
    for (const f of b.externals) f()
    expect(s.get().a).toBe(2)
  })
  test('dispose saves what is waiting, then ignores everything', async () => {
    const s = createStore('k', { a: 1 }, b)
    s.set({ a: 4 })
    s.dispose()
    await Promise.resolve()
    await Promise.resolve()
    expect(b.writes).toEqual([{ a: 4 }])
    s.set({ a: 5 })
    expect(s.get().a).toBe(4)
    expect(b.externals.length).toBe(0)
  })
  test('a failed write is reported, not thrown', async () => {
    b.write = async () => { throw new Error('disk full') }
    const s = createStore('k', { a: 1 }, b)
    s.set({ a: 2 })
    await s.flush()
    expect(b.warnings[0]).toMatch(/disk full/)
  })
  test('bad input', () => {
    expect(() => createStore('k', [] as never, b)).toThrow()
    const s = createStore('k', { a: 1 }, b)
    expect(() => s.set(5 as never)).toThrow()
  })
})
