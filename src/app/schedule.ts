// Scheduled chats (SPEC.md "Scheduled chats"): what an entry is, how it is checked, and
// when it is due. No clock of its own and no DOM, so the tests give it the time.
//
// Times of day are local: a slot is built from the day's date and the hour and minute
// (`new Date(y, m, d, h, min)`), so a daylight-saving change moves it with the clock. A
// time the clock skips runs at the time it lands on; a time that happens twice runs once,
// since each day has one slot. "Every N hours" counts real hours from the moment the
// entry was saved, so it pays no attention to the clock's changes.

import { AGENT_IDS, agentFeatures, isAgentId, type AgentId } from '@shared/agents'

/** The modes a schedule can use. Never bypass: nobody is there to watch it. */
export type ScheduleMode = 'default' | 'plan' | 'auto'
export const SCHEDULE_MODES: readonly ScheduleMode[] = ['default', 'auto', 'plan']
export const SCHEDULE_MODE_LABELS: Record<ScheduleMode, string> = { default: 'Manual', plan: 'Plan', auto: 'Auto' }

export type Repeat =
  | { kind: 'daily'; at: string }
  | { kind: 'weekdays'; at: string }
  /** `day`: 0 is Sunday, as `Date.getDay`. */
  | { kind: 'weekly'; day: number; at: string }
  | { kind: 'hours'; every: number }

export interface ScheduleEntry {
  /** Letters, digits and "-" only: it names files in the config folder. */
  id: string
  name: string
  prompt: string
  /** The folder the chat works in; null for a chat without one. */
  folder: string | null
  agent: AgentId
  /** A model id, or "default" for the agent's own. */
  model: string
  mode: ScheduleMode
  repeat: Repeat
  paused: boolean
  /**
   * When the entry was saved, or last had its schedule changed or was resumed (ms).
   * Slots before it don't count, so a new entry doesn't run at once for a time that has
   * already gone by today, and "every N hours" counts from here.
   */
  since: number
}

/** What the form gives: everything but the id and the bookkeeping. */
export type ScheduleDraft = Omit<ScheduleEntry, 'id' | 'paused' | 'since'>

export const MAX_ENTRIES = 50
export const MAX_NAME = 100
export const MAX_PROMPT = 20_000
export const MAX_HOURS = 24
const HOUR = 3_600_000
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const ID = /^[A-Za-z0-9-]{1,40}$/
const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/

/** "8:00" or "08:00" as hours and minutes; null if it isn't a time of day. */
export function parseTime(at: string): { h: number; m: number } | null {
  const match = TIME.exec(at.trim())
  return match ? { h: Number(match[1]), m: Number(match[2]) } : null
}

/** "8:00", for the list. */
export function formatTime(at: string) {
  const t = parseTime(at)
  return t ? `${t.h}:${String(t.m).padStart(2, '0')}` : at
}

export function cleanRepeat(value: unknown): Repeat | null {
  if (!isRecord(value)) return null
  const at = typeof value.at === 'string' && parseTime(value.at) ? formatTime(value.at) : null
  switch (value.kind) {
    case 'daily':
    case 'weekdays':
      return at ? { kind: value.kind, at } : null
    case 'weekly':
      return at && Number.isInteger(value.day) && (value.day as number) >= 0 && (value.day as number) <= 6 ? { kind: 'weekly', day: value.day as number, at } : null
    case 'hours':
      return Number.isInteger(value.every) && (value.every as number) >= 1 && (value.every as number) <= MAX_HOURS ? { kind: 'hours', every: value.every as number } : null
    default:
      return null
  }
}

/** A mode the agent can use; anything else, bypass included, is manual. */
export function cleanMode(mode: unknown, agent: AgentId): ScheduleMode {
  if (mode === 'auto') return 'auto'
  if (mode === 'plan' && agentFeatures(agent).allModes) return 'plan'
  return 'default'
}

/** One entry as saved, or null if it can't be used. */
export function cleanEntry(value: unknown): ScheduleEntry | null {
  if (!isRecord(value)) return null
  const id = typeof value.id === 'string' && ID.test(value.id) ? value.id : null
  const name = typeof value.name === 'string' ? value.name.trim().slice(0, MAX_NAME) : ''
  const prompt = typeof value.prompt === 'string' ? value.prompt.trim().slice(0, MAX_PROMPT) : ''
  const repeat = cleanRepeat(value.repeat)
  if (!id || !name || !prompt || !repeat) return null
  const agent = isAgentId(value.agent) ? value.agent : AGENT_IDS[0]!
  const folder = typeof value.folder === 'string' && value.folder.trim() ? value.folder.trim() : null
  return {
    id,
    name,
    prompt,
    folder,
    agent,
    model: typeof value.model === 'string' && value.model.trim() ? value.model.trim().slice(0, 200) : 'default',
    mode: cleanMode(value.mode, agent),
    repeat,
    paused: value.paused === true,
    since: typeof value.since === 'number' && Number.isFinite(value.since) ? value.since : 0,
  }
}

/** The saved list, with anything unusable (or a second entry with the same id) dropped. */
export function cleanEntries(value: unknown): ScheduleEntry[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: ScheduleEntry[] = []
  for (const v of value) {
    const e = cleanEntry(v)
    if (!e || seen.has(e.id)) continue
    seen.add(e.id)
    out.push(e)
    if (out.length >= MAX_ENTRIES) break
  }
  return out
}

/** Why the form's values can't be saved, or null. */
export function draftProblem(d: ScheduleDraft): string | null {
  if (!d.name.trim()) return 'Give it a name.'
  if (!d.prompt.trim()) return 'Write what to ask.'
  if (d.prompt.length > MAX_PROMPT) return `The prompt is longer than ${MAX_PROMPT} characters.`
  if (!cleanRepeat(d.repeat)) return d.repeat.kind === 'hours' ? `Every 1 to ${MAX_HOURS} hours.` : 'Give a time such as 8:00.'
  return null
}

/** Does a slot for this repeat fall on the day starting at `day` (local midnight)? */
function onDay(repeat: Exclude<Repeat, { kind: 'hours' }>, day: Date) {
  const weekday = day.getDay()
  if (repeat.kind === 'weekdays') return weekday >= 1 && weekday <= 5
  if (repeat.kind === 'weekly') return weekday === repeat.day
  return true
}

/** The slot on the local date of `day`, at the repeat's time. */
function slotOn(repeat: Exclude<Repeat, { kind: 'hours' }>, day: Date) {
  const t = parseTime(repeat.at)!
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), t.h, t.m).getTime()
}

/**
 * The latest time the entry was meant to run at or before `now`, and after `since`; null
 * if none has come yet. Only this one is ever run, which is why missed runs never pile up.
 */
export function latestSlot(repeat: Repeat, since: number, now: number): number | null {
  if (repeat.kind === 'hours') {
    const period = repeat.every * HOUR
    const k = Math.floor((now - since) / period)
    return k >= 1 ? since + k * period : null
  }
  const today = new Date(now)
  // Eight days back reaches last week's slot for a weekly entry.
  for (let back = 0; back <= 8; back++) {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - back)
    if (!onDay(repeat, day)) continue
    const slot = slotOn(repeat, day)
    if (slot > now) continue
    return slot > since ? slot : null
  }
  return null
}

/** The next time it is meant to run after `now`, for the list. */
export function nextSlot(repeat: Repeat, since: number, now: number): number {
  if (repeat.kind === 'hours') {
    const period = repeat.every * HOUR
    const k = Math.max(1, Math.floor((now - since) / period) + 1)
    return since + k * period
  }
  const today = new Date(now)
  for (let ahead = 0; ahead <= 8; ahead++) {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + ahead)
    if (!onDay(repeat, day)) continue
    const slot = slotOn(repeat, day)
    if (slot > now && slot > since) return slot
  }
  return now + 7 * 24 * HOUR // not reached: every repeat has a day within a week
}

/**
 * The slot to run now, or null. `last` is the newest slot already run (by any copy of
 * Tinkr sharing the config folder). If the clock was put back behind it, nothing runs
 * until the clock passes the next slot after it, so a slot never runs twice.
 */
export function dueSlot(entry: Pick<ScheduleEntry, 'repeat' | 'since' | 'paused'>, last: number | null, now: number): number | null {
  if (entry.paused) return null
  const slot = latestSlot(entry.repeat, entry.since, now)
  if (slot === null) return null
  return last !== null && slot <= last ? null : slot
}

/** "Weekdays 8:00", "Mondays 9:30", "Every 3 hours". */
export function describeRepeat(repeat: Repeat): string {
  switch (repeat.kind) {
    case 'daily':
      return `Daily ${formatTime(repeat.at)}`
    case 'weekdays':
      return `Weekdays ${formatTime(repeat.at)}`
    case 'weekly':
      return `${DAY_NAMES[repeat.day]}s ${formatTime(repeat.at)}`
    case 'hours':
      return repeat.every === 1 ? 'Every hour' : `Every ${repeat.every} hours`
  }
}

/** "today 8:00", "tomorrow 8:00", "Mon 8:00" or "Dec 24 8:00". */
export function describeWhen(at: number, now: number): string {
  const d = new Date(at)
  const time = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
  const startOf = (t: number) => {
    const x = new Date(t)
    return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  }
  const days = Math.round((startOf(at) - startOf(now)) / (24 * HOUR))
  if (days === 0) return `today ${time}`
  if (days === 1) return `tomorrow ${time}`
  if (days === -1) return `yesterday ${time}`
  if (days > 1 && days < 7) return `${DAY_NAMES[d.getDay()]!.slice(0, 3)} ${time}`
  return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${time}`
}

/** A new entry's id. */
export function newEntryId(random: () => string = () => crypto.randomUUID()) {
  return `s-${random().replace(/[^A-Za-z0-9]/g, '').slice(0, 12)}`
}

/**
 * What must not change behind the user's back: everything that decides what runs, where
 * and when. An entry whose fingerprint this copy hasn't seen from the user waits for them.
 */
export function fingerprint(e: ScheduleEntry) {
  const { id, name, prompt, folder, agent, model, mode, repeat } = e
  return JSON.stringify([id, name, prompt, folder, agent, model, mode, repeat])
}
