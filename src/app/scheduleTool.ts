// The agent's list_schedules and change_schedule. As with projects, the sidecar asks the user
// between `checkSchedule` (what it would do, shown whole, or why it can't) and `changeSchedule`.
// What a schedule asks runs later with nobody watching, so the user sees all of it first.

import { agentFeatures, isAgentId, type AgentId } from '@shared/agents'
import type { ScheduleChange } from '@shared/scheduleTool'
import {
  MAX_ENTRIES, describeRepeat, draftProblem, fromChoice,
  type ScheduleDraft, type ScheduleEntry,
} from './schedule'

/** The part of the schedules store this uses (the store itself in the app; a stand-in in tests). */
export interface ScheduleStoreLike {
  all: ScheduleEntry[]
  add(draft: ScheduleDraft): ScheduleEntry | null
  update(id: string, draft: ScheduleDraft): ScheduleEntry | null
  setPaused(id: string, paused: boolean): void
  remove(id: string): void
  runNow(id: string): Promise<string | null>
}

export interface ScheduleToolDeps {
  store: ScheduleStoreLike
  /** What a new schedule starts from: the asking chat's folder and agent. */
  folder: string | null
  agent: AgentId
  now?: () => number
}

export interface ScheduleReport {
  text: string
  isError: boolean
}

type Plan = { error: string } | { summary: string; run(): Promise<string> }

const quote = (s: string) => `"${s}"`

function find(store: ScheduleStoreLike, name: string | undefined): ScheduleEntry | string {
  const wanted = (name ?? '').trim()
  if (!wanted) return 'Name the schedule, by id or exact name (list_schedules shows them).'
  const byId = store.all.find((e) => e.id === wanted)
  if (byId) return byId
  const named = store.all.filter((e) => e.name.toLowerCase() === wanted.toLowerCase())
  if (named.length === 1) return named[0]!
  return named.length > 1 ? `Several schedules are named "${wanted}": use the id (list_schedules).` : `There is no schedule "${wanted}" (list_schedules shows them).`
}

const describe = (e: Pick<ScheduleEntry, 'repeat' | 'folder' | 'agent' | 'model' | 'mode' | 'prompt'>) =>
  `${describeRepeat(e.repeat)}, with ${e.agent}${e.model !== 'default' ? ` (${e.model})` : ''} in ${e.folder ?? 'no folder'}, ${e.mode === 'plan' ? 'in plan mode' : e.mode === 'auto' ? 'in auto mode, changing things without asking' : 'asking before changes'}:\n\n${e.prompt}`

export function listSchedules(store: ScheduleStoreLike): ScheduleReport {
  const list = store.all.map((e) => ({
    id: e.id,
    name: e.name,
    when: describeRepeat(e.repeat),
    paused: e.paused,
    agent: e.agent,
    model: e.model,
    mode: e.mode,
    folder: e.folder,
    prompt: e.prompt,
  }))
  return { text: list.length ? JSON.stringify(list, null, 1) : 'There are no scheduled chats. change_schedule with op "create" makes one.', isError: false }
}

function plan(ask: ScheduleChange, deps: ScheduleToolDeps): Plan {
  const { store } = deps
  const now = (deps.now ?? Date.now)()

  if (ask.op === 'create') {
    if (store.all.length >= MAX_ENTRIES) return { error: `Tinkr keeps at most ${MAX_ENTRIES} scheduled chats.` }
    if (!ask.repeat) return { error: 'Give `repeat`: unit (hours, days or weeks), every, and for days or weeks a time `at` such as "8:00" (weeks: also `days`).' }
    const draft = draftOf(undefined, ask, deps, now)
    if (typeof draft === 'string') return { error: draft }
    return {
      summary: `Create the scheduled chat ${quote(draft.name)}, ${describe(draft)}`,
      async run() {
        const made = store.add(draft)
        if (!made) throw new Error('the schedule could not be saved')
        return `Created ${quote(made.name)} (id ${made.id}).`
      },
    }
  }

  const found = find(store, ask.schedule)
  if (typeof found === 'string') return { error: found }
  const entry = found
  const label = quote(entry.name)

  switch (ask.op) {
    case 'edit': {
      const draft = draftOf(entry, ask, deps, now)
      if (typeof draft === 'string') return { error: draft }
      return {
        summary: `Change the scheduled chat ${label}${draft.name !== entry.name ? ` (now named ${quote(draft.name)})` : ''}. It would be: ${describe(draft)}`,
        async run() {
          if (!store.update(entry.id, draft)) throw new Error('the schedule could not be saved')
          return `Changed ${label}.`
        },
      }
    }
    case 'pause':
      if (entry.paused) return { error: `${label} is already paused.` }
      return { summary: `Pause the scheduled chat ${label}`, async run() { store.setPaused(entry.id, true); return `Paused ${label}.` } }
    case 'resume':
      if (!entry.paused) return { error: `${label} isn’t paused.` }
      return { summary: `Resume the scheduled chat ${label}, ${describeRepeat(entry.repeat)}`, async run() { store.setPaused(entry.id, false); return `Resumed ${label}.` } }
    case 'delete':
      return { summary: `Delete the scheduled chat ${label}`, async run() { store.remove(entry.id); return `Deleted ${label}.` } }
    case 'run_now':
      return {
        summary: `Run the scheduled chat ${label} now, ${describe(entry)}`,
        async run() {
          const problem = await store.runNow(entry.id)
          if (problem) throw new Error(problem)
          return `Started ${label}.`
        },
      }
    default:
      return { error: 'Unknown op.' }
  }
}

/** The entry as the form would save it: `old` (if any) with what was asked for changed. A string is why not. */
function draftOf(old: ScheduleEntry | undefined, ask: ScheduleChange, deps: ScheduleToolDeps, now: number): ScheduleDraft | string {
  const agentName = ask.agent ?? old?.agent ?? deps.agent
  if (!isAgentId(agentName)) return `There is no agent "${agentName}".`
  if (ask.mode === 'plan' && !agentFeatures(agentName).allModes) return `${agentName} has no plan mode; use "default".`
  const repeat = ask.repeat
    ? fromChoice({ unit: ask.repeat.unit, every: ask.repeat.every, days: ask.repeat.days ?? [1, 2, 3, 4, 5], at: ask.repeat.at ?? '8:00' }, now)
    : old?.repeat
  if (!repeat) return 'Give `repeat`.'
  const draft: ScheduleDraft = {
    name: (ask.name ?? old?.name ?? '').trim(),
    prompt: (ask.prompt ?? old?.prompt ?? '').trim(),
    folder: ask.folder === undefined ? (old ? old.folder : deps.folder) : ask.folder.trim() || null,
    agent: agentName,
    model: (ask.model ?? old?.model ?? 'default').trim() || 'default',
    mode: ask.mode ?? old?.mode ?? 'default',
    repeat,
  }
  // The agent can't turn a schedule to auto: a mode it didn't ask about stays as it was, which
  // the user may have set to auto themselves, but that is only ever kept, never given.
  return draftProblem(draft) ?? draft
}

export async function checkSchedule(ask: ScheduleChange, deps: ScheduleToolDeps): Promise<ScheduleReport> {
  const planned = plan(ask, deps)
  return 'error' in planned ? { text: planned.error, isError: true } : { text: planned.summary, isError: false }
}

export async function changeSchedule(ask: ScheduleChange, deps: ScheduleToolDeps): Promise<ScheduleReport> {
  const planned = plan(ask, deps)
  if ('error' in planned) return { text: planned.error, isError: true }
  try {
    return { text: await planned.run(), isError: false }
  } catch (e) {
    return { text: `Not done: ${e instanceof Error ? e.message : String(e)}`, isError: true }
  }
}
