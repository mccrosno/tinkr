// Runs scheduled chats while Tinkr is open (SPEC.md "Scheduled chats"). It looks every
// half minute, and again when the window comes back after sleep, at what is due by the
// wall clock: a timer that slept doesn't matter, since nothing waits for one to fire.
//
// Several copies of Tinkr (two windows, or a second copy) can share a config folder. They
// agree through files in `<config>/schedule/`, made with "create new", which only one
// program can win:
//   <id>@<slot>.run  a slot was taken (run, or skipped because its folder was gone)
//   <id>.lock        a run of the entry is going in some copy; it is rewritten every look,
//                    and one that hasn't been for STALE_MS is left over from a copy that
//                    closed or crashed, and is taken over.

import type { FileSystem } from '../workspace/fs'
import { joinPath } from '../workspace/fs'
import { dueSlot, type ScheduleEntry } from './schedule'

export const TICK_MS = 30_000
/** A lock not rewritten for this long belongs to a copy that is gone. */
export const STALE_MS = 3 * 60_000
/** After this copy was asleep (or just started), others get this long to show they're alive. */
export const GRACE_MS = 2 * 60_000
/** Scheduled runs going at once in one copy; more wait for one to end. */
export const MAX_SCHEDULED_RUNNING = 3
/** Claims kept for each entry when tidying (the newest says what has run). */
const KEEP_CLAIMS = 3
const TIDY_EVERY_TICKS = 120 // about an hour

/** The files that let copies of Tinkr agree. A fake in the tests. */
export interface RunClaims {
  /** The newest slot taken for each entry. */
  lastSlots(): Promise<Record<string, number>>
  /** Take a slot. False if it was taken already. */
  claim(entryId: string, slot: number): Promise<boolean>
  /** Mark the entry as running here. False if a live copy has it; a stale lock is taken over when `mayBreak`. */
  lock(entryId: string, mayBreak: boolean): Promise<boolean>
  /** Still running here. */
  beat(entryId: string): Promise<void>
  release(entryId: string): Promise<void>
  /** Drop old claims, and old files of entries that are gone. */
  tidy(entryIds: string[]): Promise<void>
}

export type RunResult =
  | { kind: 'started'; at: number; slot: number | null; chat: string }
  | { kind: 'skipped' | 'failed'; at: number; slot: number | null; text: string }

export interface SchedulerHost {
  now(): number
  entries(): ScheduleEntry[]
  claims: RunClaims
  /** The agent is connected, so a chat can start. */
  ready(): boolean
  /** A chat of this entry is still running (or waiting for an answer) in this copy. */
  running(entryId: string): boolean
  /** Scheduled chats running in this copy. */
  runningCount(): number
  /** How many may run at once (MAX_SCHEDULED_RUNNING unless the user chose otherwise). */
  maxRunning?(): number
  folderExists(path: string): Promise<boolean>
  /** Start the entry's chat; its key, or why it couldn't. */
  start(entry: ScheduleEntry, slot: number | null): Promise<{ chat: string } | { error: string }>
  report(entryId: string, result: RunResult): void
  log?(text: string): void
}

export class Scheduler {
  /** Entries whose lock this copy holds. */
  private held = new Set<string>()
  /** Entries whose chat is being started: not running yet, but their lock must stay. */
  private starting = new Set<string>()
  private ticking: Promise<void> | null = null
  private lastTick: number | null = null
  private graceUntil: number
  private ticks = 0

  constructor(private host: SchedulerHost) {
    this.graceUntil = host.now() + GRACE_MS
  }


  /** Look at what's due. Calls made while one runs wait for it rather than overlapping. */
  tick(): Promise<void> {
    if (!this.ticking) this.ticking = this.look().finally(() => (this.ticking = null))
    return this.ticking
  }

  private async look() {
    const { host } = this
    const now = host.now()
    // A gap (sleep, a frozen window) or a clock change: other copies were asleep too, and
    // their locks look old. Wait a little before calling any of them stale.
    if (this.lastTick !== null && Math.abs(now - this.lastTick) > TICK_MS * 3) this.graceUntil = now + GRACE_MS
    this.lastTick = now
    const mayBreak = now >= this.graceUntil
    const entries = host.entries()
    for (const id of [...this.held]) {
      if (this.starting.has(id) || host.running(id)) await host.claims.beat(id).catch(() => {})
      else await this.release(id)
    }
    if (++this.ticks % TIDY_EVERY_TICKS === 1) await host.claims.tidy(entries.map((e) => e.id)).catch((e) => host.log?.(`couldn't tidy the schedule's files: ${String(e)}`))
    let last: Record<string, number>
    try {
      last = await host.claims.lastSlots()
    } catch (e) {
      host.log?.(`couldn't read the schedule's files: ${String(e)}`)
      return
    }
    for (const entry of entries) {
      const slot = dueSlot(entry, last[entry.id] ?? null, now)
      if (slot === null) continue
      // Due, but its last run is still going: it runs when that ends, if this is still the latest slot.
      if (this.held.has(entry.id) || host.running(entry.id)) continue
      if (!host.ready() || host.runningCount() >= (host.maxRunning?.() ?? MAX_SCHEDULED_RUNNING)) continue
      if (!(await host.claims.lock(entry.id, mayBreak).catch(() => false))) continue
      this.held.add(entry.id)
      if (!(await host.claims.claim(entry.id, slot).catch(() => false))) {
        // Another copy took this slot first.
        await this.release(entry.id)
        continue
      }
      await this.launch(entry, slot)
    }
  }

  /**
   * "Run now": the entry's chat at once, outside its schedule. Refused while a run of it
   * is going anywhere, or past the limit. Returns why it didn't start, or null.
   */
  async runNow(entry: ScheduleEntry): Promise<string | null> {
    const { host } = this
    if (this.starting.has(entry.id) || host.running(entry.id)) return 'It is already running.'
    // A lock still held for a run that has ended (the next look would let it go).
    if (this.held.has(entry.id)) await this.release(entry.id)
    if (!host.ready()) return 'The agent is not connected yet.'
    const most = host.maxRunning?.() ?? MAX_SCHEDULED_RUNNING
    if (host.runningCount() >= most) return `At most ${most} scheduled chats run at once. Wait for one to finish.`
    if (!(await host.claims.lock(entry.id, host.now() >= this.graceUntil).catch(() => false))) return 'It is running in another Tinkr window.'
    this.held.add(entry.id)
    const result = await this.launch(entry, null)
    return result.kind === 'started' ? null : result.text
  }

  private async launch(entry: ScheduleEntry, slot: number | null): Promise<RunResult> {
    const { host } = this
    const at = host.now()
    let result: RunResult
    this.starting.add(entry.id)
    if (entry.folder && !(await host.folderExists(entry.folder).catch(() => false))) {
      result = { kind: 'skipped', at, slot, text: `Not run: the folder ${entry.folder} isn't there.` }
    } else {
      try {
        const started = await host.start(entry, slot)
        result = 'chat' in started ? { kind: 'started', at, slot, chat: started.chat } : { kind: 'failed', at, slot, text: started.error }
      } catch (e) {
        result = { kind: 'failed', at, slot, text: String(e) }
      }
    }
    this.starting.delete(entry.id)
    if (result.kind !== 'started') await this.release(entry.id)
    host.report(entry.id, result)
    return result
  }

  private async release(id: string) {
    this.held.delete(id)
    await this.host.claims.release(id).catch(() => {})
  }

  /** Tinkr is closing: let other copies take over at once. */
  async stop() {
    for (const id of [...this.held]) await this.release(id)
  }
}

/** The claims as files in `dir` (made if missing). `me` tells this copy's locks from others'. */
export function fileClaims(fs: FileSystem & { mkdir(path: string): Promise<void> }, dir: string, me: string, now: () => number): RunClaims {
  const runFile = (id: string, slot: number) => joinPath(dir, `${id}@${slot}.run`)
  const lockFile = (id: string) => joinPath(dir, `${id}.lock`)
  /** Locks seen unreadable once (being written); the second time they count as stale. */
  const unreadable = new Set<string>()
  let made = false
  const ensure = async () => {
    if (made) return
    await fs.mkdir(dir)
    made = true
  }
  const writeLock = (id: string) => fs.writeText(lockFile(id), JSON.stringify({ by: me, beat: now() }))
  async function names() {
    await ensure()
    return (await fs.readDir(dir)).filter((e) => !e.isDir).map((e) => e.name)
  }
  const parseRun = (name: string) => {
    const m = /^([A-Za-z0-9-]+)@(-?\d+)\.run$/.exec(name)
    return m ? { id: m[1]!, slot: Number(m[2]) } : null
  }

  async function lockState(id: string): Promise<'mine' | 'live' | 'stale' | 'gone'> {
    let text: string
    try {
      text = await fs.readText(lockFile(id))
    } catch {
      return 'gone'
    }
    try {
      const { by, beat } = JSON.parse(text) as { by?: unknown; beat?: unknown }
      unreadable.delete(id)
      if (by === me) return 'mine'
      // Either way: a clock put back makes a live lock look like it's from the future.
      return typeof beat === 'number' && Math.abs(now() - beat) <= STALE_MS ? 'live' : 'stale'
    } catch {
      if (unreadable.has(id)) return 'stale'
      unreadable.add(id)
      return 'live'
    }
  }

  return {
    async lastSlots() {
      const out: Record<string, number> = {}
      for (const name of await names()) {
        const run = parseRun(name)
        if (run && (out[run.id] === undefined || run.slot > out[run.id]!)) out[run.id] = run.slot
      }
      return out
    },
    async claim(id, slot) {
      await ensure()
      try {
        await fs.createFile(runFile(id, slot))
        return true
      } catch {
        return false
      }
    },
    async lock(id, mayBreak) {
      await ensure()
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await fs.createFile(lockFile(id))
          await writeLock(id)
          return true
        } catch {
          const state = await lockState(id)
          if (state === 'mine') return true
          if (state === 'live' || (state === 'stale' && !mayBreak)) return false
          if (state === 'stale') await fs.remove(lockFile(id)).catch(() => {})
        }
      }
      return false
    },
    async beat(id) {
      if ((await lockState(id)) === 'mine') await writeLock(id)
    },
    async release(id) {
      if ((await lockState(id)) === 'mine') await fs.remove(lockFile(id))
    },
    async tidy(ids) {
      const known = new Set(ids)
      const runs = new Map<string, { name: string; slot: number }[]>()
      for (const name of await names()) {
        const run = parseRun(name)
        if (run) runs.set(run.id, [...(runs.get(run.id) ?? []), { name, slot: run.slot }])
        else if (name.endsWith('.lock') && !known.has(name.slice(0, -5)) && (await lockState(name.slice(0, -5))) === 'stale') await fs.remove(joinPath(dir, name)).catch(() => {})
      }
      // An entry this copy doesn't know may be one another copy has just made, so only
      // its old claims go.
      const old = now() - 8 * 24 * 3_600_000
      for (const [id, list] of runs) {
        const drop = known.has(id) ? list.sort((a, b) => b.slot - a.slot).slice(KEEP_CLAIMS) : list.filter((r) => r.slot < old)
        for (const r of drop) await fs.remove(joinPath(dir, r.name)).catch(() => {})
      }
    },
  }
}
