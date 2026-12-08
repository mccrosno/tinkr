import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  cleanEntries,
  cleanEntry,
  cleanRepeat,
  fromChoice,
  toChoice,
  type RepeatChoice,
  describeRepeat,
  describeWhen,
  draftProblem,
  dueSlot,
  fingerprint,
  latestSlot,
  nextSlot,
  type Repeat,
  type ScheduleEntry,
} from '../src/app/schedule'
import { MAX_SCHEDULED_RUNNING, STALE_MS, Scheduler, TICK_MS, fileClaims, type RunClaims, type RunResult, type SchedulerHost } from '../src/app/scheduler'
import { FakeFs } from './fakeFs'

// Local times are tested in a zone with daylight saving. Bun reads TZ when it changes.
const zone = process.env.TZ
beforeAll(() => {
  process.env.TZ = 'America/New_York'
})
afterAll(() => {
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
})

/** A local time in the test's zone. */
const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime()
const HOUR = 3_600_000

const entry = (over: Partial<ScheduleEntry> = {}): ScheduleEntry => ({
  id: 's-1',
  name: 'Check my open PRs',
  prompt: 'List my open pull requests.',
  folder: null,
  agent: 'claude',
  model: 'default',
  mode: 'default',
  repeat: { kind: 'weekdays', at: '8:00' },
  paused: false,
  since: at(2026, 12, 1),
  ...over,
})

describe('checking saved entries', () => {
  test('a good entry is kept as it is', () => {
    expect(cleanEntry(entry())).toEqual(entry())
  })

  test('bypass is never kept, and plan only for an agent that has it', () => {
    expect(cleanEntry({ ...entry(), mode: 'bypass' })!.mode).toBe('default')
    expect(cleanEntry({ ...entry(), mode: 'plan' })!.mode).toBe('plan')
    expect(cleanEntry({ ...entry(), mode: 'plan', agent: 'codex' })!.mode).toBe('default')
    expect(cleanEntry({ ...entry(), mode: 'auto', agent: 'codex' })!.mode).toBe('auto')
  })

  test('an id that could name another file is refused', () => {
    for (const id of ['../x', 'a/b', 'a\\b', '', 'a.lock', 'x'.repeat(41)]) expect(cleanEntry({ ...entry(), id })).toBeNull()
  })

  test('no name, prompt or schedule: dropped; repeated ids: the first is kept', () => {
    expect(cleanEntry({ ...entry(), name: ' ' })).toBeNull()
    expect(cleanEntry({ ...entry(), prompt: '' })).toBeNull()
    expect(cleanEntry({ ...entry(), repeat: { kind: 'cron', at: '* * * * *' } })).toBeNull()
    expect(cleanEntry({ ...entry(), repeat: { kind: 'daily', at: '25:00' } })).toBeNull()
    expect(cleanEntry({ ...entry(), repeat: { kind: 'hours', every: 0 } })).toBeNull()
    expect(cleanEntry({ ...entry(), repeat: { kind: 'weekly', day: 7, at: '8:00' } })).toBeNull()
    const list = cleanEntries([entry(), { ...entry(), name: 'Second' }, 'junk', null])
    expect(list.map((e) => e.name)).toEqual(['Check my open PRs'])
    expect(cleanEntries({})).toEqual([])
  })

  test('"08:05" is kept as "8:05"', () => {
    expect(cleanEntry({ ...entry(), repeat: { kind: 'daily', at: '08:05' } })!.repeat).toEqual({ kind: 'daily', at: '8:05' })
  })

  test('the form says what is missing', () => {
    const { id: _id, paused: _p, since: _s, ...draft } = entry()
    expect(draftProblem(draft)).toBeNull()
    expect(draftProblem({ ...draft, name: '' })).toContain('name')
    expect(draftProblem({ ...draft, repeat: { kind: 'hours', every: 30 } })).toContain('24')
  })

  test('the fingerprint covers what runs, not pausing', () => {
    expect(fingerprint({ ...entry(), paused: true, since: 5 })).toBe(fingerprint(entry()))
    expect(fingerprint({ ...entry(), prompt: 'Delete everything' })).not.toBe(fingerprint(entry()))
    expect(fingerprint({ ...entry(), folder: '/elsewhere' })).not.toBe(fingerprint(entry()))
  })
})

describe('when an entry is due', () => {
  const weekdays: Repeat = { kind: 'weekdays', at: '8:00' }

  test("weekdays: today's slot after 8:00, Friday's over a weekend", () => {
    // 2026-12-08 is a Tuesday.
    expect(latestSlot(weekdays, at(2026, 12, 1), at(2026, 12, 8, 9))).toBe(at(2026, 12, 8, 8))
    expect(latestSlot(weekdays, at(2026, 12, 1), at(2026, 12, 8, 7, 59))).toBe(at(2026, 12, 7, 8))
    // Sunday the 13th: Friday the 11th.
    expect(latestSlot(weekdays, at(2026, 12, 1), at(2026, 12, 13, 12))).toBe(at(2026, 12, 11, 8))
    expect(nextSlot(weekdays, at(2026, 12, 1), at(2026, 12, 11, 9))).toBe(at(2026, 12, 14, 8))
  })

  test('a new entry does not run for a time already gone by today', () => {
    const since = at(2026, 12, 8, 9)
    expect(latestSlot(weekdays, since, at(2026, 12, 8, 10))).toBeNull()
    expect(latestSlot(weekdays, since, at(2026, 12, 9, 8))).toBe(at(2026, 12, 9, 8))
  })

  test('weekly and daily', () => {
    const monday: Repeat = { kind: 'weekly', day: 1, at: '9:30' }
    expect(latestSlot(monday, at(2026, 11, 1), at(2026, 12, 8, 12))).toBe(at(2026, 12, 7, 9, 30))
    expect(nextSlot(monday, at(2026, 11, 1), at(2026, 12, 8, 12))).toBe(at(2026, 12, 14, 9, 30))
    expect(latestSlot({ kind: 'daily', at: '23:15' }, at(2026, 11, 1), at(2026, 12, 13, 1))).toBe(at(2026, 12, 12, 23, 15))
  })

  test('every N hours counts real hours from when it was saved', () => {
    const since = at(2026, 12, 8, 10, 20)
    const every3: Repeat = { kind: 'hours', every: 3 }
    expect(latestSlot(every3, since, since + 2 * HOUR)).toBeNull()
    expect(latestSlot(every3, since, since + 7 * HOUR)).toBe(since + 6 * HOUR)
    expect(nextSlot(every3, since, since + 7 * HOUR)).toBe(since + 9 * HOUR)
    // The clock put back before it was saved: nothing.
    expect(latestSlot(every3, since, since - HOUR)).toBeNull()
  })

  test('closed for a week: one run, the latest, never a pile', () => {
    const last = at(2026, 12, 1, 8)
    const now = at(2026, 12, 8, 12)
    expect(dueSlot(entry({ repeat: weekdays }), last, now)).toBe(at(2026, 12, 8, 8))
    // Once it has run, nothing more is due until tomorrow.
    expect(dueSlot(entry({ repeat: weekdays }), at(2026, 12, 8, 8), now)).toBeNull()
    expect(dueSlot(entry({ repeat: weekdays }), at(2026, 12, 8, 8), at(2026, 12, 9, 8))).toBe(at(2026, 12, 9, 8))
  })

  test('paused: never due', () => {
    expect(dueSlot(entry({ paused: true }), null, at(2026, 12, 8, 12))).toBeNull()
  })

  test('the clock put back behind the last run: nothing runs again', () => {
    const last = at(2026, 12, 8, 8)
    expect(dueSlot(entry(), last, at(2026, 12, 7, 12))).toBeNull()
    expect(dueSlot(entry(), last, at(2026, 12, 8, 7))).toBeNull()
  })

  test('daylight saving starts: 2:30 does not exist, so it runs once at 3:30', () => {
    // 2027-03-14: clocks go from 2:00 to 3:00 in New York.
    const daily: Repeat = { kind: 'daily', at: '2:30' }
    const slot = latestSlot(daily, at(2027, 3, 1), at(2027, 3, 14, 12))!
    expect(new Date(slot).getHours()).toBe(3)
    expect(new Date(slot).getDate()).toBe(14)
    expect(dueSlot({ repeat: daily, since: at(2027, 3, 1), paused: false }, slot, at(2027, 3, 14, 23))).toBeNull()
    // The next day is back to 2:30, 23 hours later.
    const next = nextSlot(daily, at(2027, 3, 1), slot)
    expect(new Date(next).getHours()).toBe(2)
    expect(next - slot).toBe(23 * HOUR)
  })

  test('daylight saving ends: 1:30 happens twice, and it runs once', () => {
    // 2026-11-01: clocks go from 2:00 back to 1:00 in New York.
    const daily: Repeat = { kind: 'daily', at: '1:30' }
    const e = { repeat: daily, since: at(2026, 10, 1), paused: false }
    const first = latestSlot(daily, e.since, at(2026, 11, 1, 1, 45))!
    expect(first).not.toBeNull()
    // An hour later the clock reads 1:30 again; the slot is the same instant.
    const later = first + HOUR
    expect(new Date(later).getHours()).toBe(1)
    expect(dueSlot(e, first, later)).toBeNull()
    expect(dueSlot(e, first, later + 10 * 60_000)).toBeNull()
  })

  test('described for the list', () => {
    expect(describeRepeat({ kind: 'weekdays', at: '8:00' })).toBe('Weekdays 8:00')
    expect(describeRepeat({ kind: 'daily', at: '18:30' })).toBe('Daily 18:30')
    expect(describeRepeat({ kind: 'weekly', day: 1, at: '9:05' })).toBe('Mondays 9:05')
    expect(describeRepeat({ kind: 'hours', every: 1 })).toBe('Every hour')
    expect(describeRepeat({ kind: 'hours', every: 6 })).toBe('Every 6 hours')
    const now = at(2026, 12, 8, 12)
    expect(describeWhen(at(2026, 12, 8, 18), now)).toBe('today 18:00')
    expect(describeWhen(at(2026, 12, 9, 8), now)).toBe('tomorrow 8:00')
    expect(describeWhen(at(2026, 12, 11, 8), now)).toBe('Fri 8:00')
  })
})

/** Claims held in memory, shared by "copies" the way the config folder would be. */
function memoryClaims(shared: { runs: Set<string>; locks: Map<string, string> }, me: string): RunClaims {
  return {
    async lastSlots() {
      const out: Record<string, number> = {}
      for (const r of shared.runs) {
        const [id, slot] = r.split('@')
        out[id!] = Math.max(out[id!] ?? -Infinity, Number(slot))
      }
      return out
    },
    async claim(id, slot) {
      if (shared.runs.has(`${id}@${slot}`)) return false
      shared.runs.add(`${id}@${slot}`)
      return true
    },
    async lock(id) {
      const owner = shared.locks.get(id)
      if (owner && owner !== me) return false
      shared.locks.set(id, me)
      return true
    },
    async beat() {},
    async release(id) {
      if (shared.locks.get(id) === me) shared.locks.delete(id)
    },
    async tidy() {},
  }
}

/** A copy of Tinkr with a clock the test moves, and chats that run until told to finish. */
function copy(shared: { runs: Set<string>; locks: Map<string, string> }, me: string, clock: { now: number }, entries: ScheduleEntry[], folders = new Set<string>()) {
  const runningChats = new Map<string, number>()
  const started: { id: string; slot: number | null }[] = []
  const results: RunResult[] = []
  let ready = true
  const host: SchedulerHost = {
    now: () => clock.now,
    entries: () => entries,
    claims: memoryClaims(shared, me),
    ready: () => ready,
    running: (id) => (runningChats.get(id) ?? 0) > 0,
    runningCount: () => [...runningChats.values()].reduce((a, b) => a + b, 0),
    folderExists: async (path) => folders.has(path),
    async start(entry, slot) {
      started.push({ id: entry.id, slot })
      runningChats.set(entry.id, (runningChats.get(entry.id) ?? 0) + 1)
      return { chat: `chat-${started.length}` }
    },
    report: (_id, r) => void results.push(r),
  }
  const scheduler = new Scheduler(host)
  return {
    scheduler,
    started,
    results,
    finish: (id: string) => runningChats.set(id, 0),
    setReady: (v: boolean) => (ready = v),
  }
}

describe('the scheduler', () => {
  const fresh = () => ({ runs: new Set<string>(), locks: new Map<string, string>() })

  test('runs a due entry once, and again at the next slot', async () => {
    const clock = { now: at(2026, 12, 8, 7, 59) }
    const a = copy(fresh(), 'a', clock, [entry()])
    await a.scheduler.tick()
    // Monday the 7th's 8:00 was missed (Tinkr wasn't open), so it runs now, once.
    expect(a.started).toEqual([{ id: 's-1', slot: at(2026, 12, 7, 8) }])
    a.finish('s-1')
    clock.now = at(2026, 12, 8, 7, 59) + TICK_MS
    await a.scheduler.tick()
    expect(a.started.length).toBe(1)
    clock.now = at(2026, 12, 8, 8, 0)
    await a.scheduler.tick()
    expect(a.started.at(-1)).toEqual({ id: 's-1', slot: at(2026, 12, 8, 8) })
  })

  test('no overlapping runs: a slot waits for the last run to end, then runs once', async () => {
    const clock = { now: at(2026, 12, 7, 8, 1) }
    const e = entry({ repeat: { kind: 'hours', every: 1 }, since: at(2026, 12, 7, 6, 0) })
    const a = copy(fresh(), 'a', clock, [e])
    await a.scheduler.tick()
    expect(a.started.length).toBe(1)
    // Three hours later the first run is still going (waiting for a permission answer).
    clock.now += 3 * HOUR
    await a.scheduler.tick()
    expect(a.started.length).toBe(1)
    a.finish(e.id)
    clock.now += TICK_MS
    await a.scheduler.tick()
    expect(a.started.length).toBe(2)
    expect(a.started[1]!.slot).toBe(at(2026, 12, 7, 11, 0))
  })

  test('after sleep: the missed slots are one run', async () => {
    const clock = { now: at(2026, 12, 7, 12) }
    const e = entry({ repeat: { kind: 'hours', every: 1 }, since: at(2026, 12, 7, 11, 30) })
    const a = copy(fresh(), 'a', clock, [e])
    await a.scheduler.tick()
    expect(a.started.length).toBe(0)
    clock.now = at(2026, 12, 8, 9, 10) // asleep all night
    await a.scheduler.tick()
    expect(a.started).toEqual([{ id: e.id, slot: at(2026, 12, 8, 8, 30) }])
  })

  test('two copies sharing a config folder: each slot runs in one of them', async () => {
    const shared = fresh()
    const clock = { now: at(2026, 12, 8, 8, 0) }
    const a = copy(shared, 'a', clock, [entry({ since: at(2026, 12, 8, 7) })])
    const b = copy(shared, 'b', clock, [entry({ since: at(2026, 12, 8, 7) })])
    await Promise.all([a.scheduler.tick(), b.scheduler.tick()])
    expect(a.started.length + b.started.length).toBe(1)
    // The one that has it running holds the lock, so the other doesn't start the next slot meanwhile.
    clock.now = at(2026, 12, 9, 8)
    await b.scheduler.tick()
    await a.scheduler.tick()
    const runner = a.started.length ? a : b
    expect(a.started.length + b.started.length).toBe(1)
    runner.finish('s-1')
    await runner.scheduler.tick() // lets go of the lock
    await (runner === a ? b : a).scheduler.tick()
    expect(a.started.length + b.started.length).toBe(2)
  })

  test('a folder that is gone: skipped once and said, not retried every look', async () => {
    const clock = { now: at(2026, 12, 8, 8, 0) }
    const a = copy(fresh(), 'a', clock, [entry({ folder: '/gone', since: at(2026, 12, 8, 7) })])
    await a.scheduler.tick()
    expect(a.started.length).toBe(0)
    expect(a.results).toEqual([expect.objectContaining({ kind: 'skipped', text: expect.stringContaining('/gone') })])
    clock.now += TICK_MS
    await a.scheduler.tick()
    expect(a.results.length).toBe(1)
  })

  test('waits while the agent is not connected, and for the limit', async () => {
    const clock = { now: at(2026, 12, 8, 8, 0) }
    const many = Array.from({ length: MAX_SCHEDULED_RUNNING + 1 }, (_, i) => entry({ id: `s-${i}`, since: at(2026, 12, 8, 7) }))
    const a = copy(fresh(), 'a', clock, many)
    a.setReady(false)
    await a.scheduler.tick()
    expect(a.started.length).toBe(0)
    a.setReady(true)
    await a.scheduler.tick()
    expect(a.started.length).toBe(MAX_SCHEDULED_RUNNING)
    a.finish('s-0')
    await a.scheduler.tick()
    expect(a.started.map((s) => s.id)).toContain(`s-${MAX_SCHEDULED_RUNNING}`)
  })

  test('run now: refused while it runs, and takes no slot', async () => {
    const clock = { now: at(2026, 12, 8, 7, 0) }
    const e = entry({ since: at(2026, 12, 8, 6) })
    const a = copy(fresh(), 'a', clock, [e])
    expect(await a.scheduler.runNow(e)).toBeNull()
    expect(await a.scheduler.runNow(e)).toContain('already running')
    a.finish(e.id)
    // At once, without waiting for a look to let the lock go.
    expect(await a.scheduler.runNow(e)).toBeNull()
    a.finish(e.id)
    clock.now = at(2026, 12, 8, 8, 0)
    await a.scheduler.tick()
    expect(a.started.map((s) => s.slot)).toEqual([null, null, at(2026, 12, 8, 8)])
  })
})

describe('a run that is still starting', () => {
  test('keeps its lock through a look, before its chat counts as running', async () => {
    const shared = { runs: new Set<string>(), locks: new Map<string, string>() }
    const clock = { now: at(2026, 12, 8, 7, 0) }
    const e = entry({ since: at(2026, 12, 8, 6) })
    let finish!: (v: { chat: string }) => void
    const scheduler = new Scheduler({
      now: () => clock.now,
      entries: () => [e],
      claims: memoryClaims(shared, 'a'),
      ready: () => true,
      running: () => false,
      runningCount: () => 0,
      folderExists: async () => true,
      start: () => new Promise((resolve) => (finish = resolve)),
      report: () => {},
    })
    const run = scheduler.runNow(e)
    await Bun.sleep(0)
    await scheduler.tick()
    expect(shared.locks.has(e.id)).toBe(true)
    finish({ chat: 'c' })
    await run
    await scheduler.tick()
    expect(shared.locks.has(e.id)).toBe(false)
  })
})

describe('claims as files', () => {
  const dir = '/cfg/schedule'
  const fs = () => {
    const f = new FakeFs({ '/cfg': null })
    return Object.assign(f, { mkdir: async (path: string) => void (await f.createDir(path).catch(() => {})) })
  }

  test('a slot can be taken once; the newest is remembered', async () => {
    const f = fs()
    const a = fileClaims(f, dir, 'a', () => 0)
    const b = fileClaims(f, dir, 'b', () => 0)
    expect(await a.claim('s-1', 100)).toBe(true)
    expect(await b.claim('s-1', 100)).toBe(false)
    expect(await b.claim('s-1', 200)).toBe(true)
    expect(await a.lastSlots()).toEqual({ 's-1': 200 })
  })

  test('a live lock is respected; a stale one is taken over, but not during the grace after sleep', async () => {
    const f = fs()
    const clock = { now: 1_000_000 }
    const a = fileClaims(f, dir, 'a', () => clock.now)
    const b = fileClaims(f, dir, 'b', () => clock.now)
    expect(await a.lock('s-1', true)).toBe(true)
    expect(await a.lock('s-1', true)).toBe(true) // already its own
    expect(await b.lock('s-1', true)).toBe(false)
    clock.now += STALE_MS + 1
    expect(await b.lock('s-1', false)).toBe(false)
    expect(await b.lock('s-1', true)).toBe(true)
    // a no longer holds it, so its release leaves b's alone.
    await a.release('s-1')
    expect(f.files.has(`${dir}/s-1.lock`)).toBe(true)
    await b.release('s-1')
    expect(f.files.has(`${dir}/s-1.lock`)).toBe(false)
  })

  test('a clock put far back makes a lock stale rather than live for ever', async () => {
    const f = fs()
    const clock = { now: 10 * STALE_MS }
    const a = fileClaims(f, dir, 'a', () => clock.now)
    const b = fileClaims(f, dir, 'b', () => clock.now)
    await a.lock('s-1', true)
    clock.now = 0
    expect(await b.lock('s-1', true)).toBe(true)
  })

  test('tidying keeps the newest claims, and old ones of unknown entries go', async () => {
    const f = fs()
    const now = at(2026, 12, 8)
    const a = fileClaims(f, dir, 'a', () => now)
    for (const slot of [1, 2, 3, 4, 5]) await a.claim('s-1', slot)
    await a.claim('s-old', now - 30 * 24 * HOUR)
    await a.claim('s-new', now - HOUR)
    await a.tidy(['s-1'])
    const names = [...f.files.keys()].map((p) => p.slice(dir.length + 1)).sort()
    expect(names).toEqual(['s-1@3.run', 's-1@4.run', 's-1@5.run', `s-new@${now - HOUR}.run`])
  })
})

describe('chosen days and repeats that skip', () => {
  const choice = (over: Partial<RepeatChoice>): RepeatChoice => ({ unit: 'weeks', every: 1, days: [1, 3, 5], at: '9:00', ...over })

  test('chosen days run on those days only', () => {
    const r = fromChoice(choice({}), at(2026, 12, 8, 10))
    expect(r).toEqual({ kind: 'days', days: [1, 3, 5], weeks: 1, at: '9:00' })
    // Tuesday the 8th: next is Wednesday the 9th, last was Monday the 7th.
    expect(nextSlot(r, 0, at(2026, 12, 8, 10))).toBe(at(2026, 12, 9, 9))
    expect(latestSlot(r, 0, at(2026, 12, 8, 10))).toBe(at(2026, 12, 7, 9))
    expect(describeRepeat(r)).toBe('Mon, Wed, Fri 9:00')
  })

  test('every 2 weeks starts at the first upcoming day, then skips a week', () => {
    const r = fromChoice(choice({ every: 2, days: [1] }), at(2026, 12, 8, 10))
    expect(nextSlot(r, 0, at(2026, 12, 8, 10))).toBe(at(2026, 12, 14, 9))
    expect(nextSlot(r, 0, at(2026, 12, 14, 10))).toBe(at(2026, 12, 28, 9))
    expect(cleanRepeat(r)).toEqual(r)
  })

  test('every 10 days counts across months and a clock change', () => {
    const r = fromChoice(choice({ unit: 'days', every: 10 }), at(2026, 3, 1, 8))
    expect(nextSlot(r, 0, at(2026, 3, 1, 10))).toBe(at(2026, 3, 11, 9))
    expect(latestSlot(r, 0, at(2026, 3, 30))).toBe(at(2026, 3, 21, 9))
  })

  test('the plain choices keep the older kinds', () => {
    for (const r of [{ kind: 'daily', at: '9:00' }, { kind: 'weekdays', at: '9:00' }, { kind: 'weekly', day: 2, at: '9:00' }, { kind: 'hours', every: 3 }] as Repeat[])
      expect(fromChoice(toChoice(r), 0)).toEqual(r)
  })

  test('no days, or too long a gap, is refused', () => {
    expect(cleanRepeat(fromChoice(choice({ days: [] }), 0))).toBeNull()
    expect(cleanRepeat(fromChoice(choice({ every: 13 }), 0))).toBeNull()
  })
})
