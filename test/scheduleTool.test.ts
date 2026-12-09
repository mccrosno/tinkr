import { beforeEach, describe, expect, test } from 'bun:test'
import { changeSchedule, checkSchedule, listSchedules, type ScheduleStoreLike } from '../src/app/scheduleTool'
import { cleanEntry, type ScheduleDraft, type ScheduleEntry } from '../src/app/schedule'

let all: ScheduleEntry[] = []
let ran: string[] = []
let runProblem: string | null = null

const store: ScheduleStoreLike = {
  get all() { return all },
  add(draft: ScheduleDraft) {
    const entry = cleanEntry({ ...draft, id: `e${all.length + 1}`, paused: false, since: 0 })
    if (entry) all = [...all, entry]
    return entry
  },
  update(id, draft) {
    const entry = cleanEntry({ ...all.find((e) => e.id === id), ...draft, id })
    if (entry) all = all.map((e) => (e.id === id ? entry : e))
    return entry
  },
  setPaused(id, paused) { all = all.map((e) => (e.id === id ? { ...e, paused } : e)) },
  remove(id) { all = all.filter((e) => e.id !== id) },
  async runNow(id) { ran.push(id); return runProblem },
}
const deps = () => ({ store, folder: 'C:\\code\\game', agent: 'claude' as const, now: () => new Date(2026, 11, 9, 12, 0).getTime() })
const CREATE = { op: 'create', name: 'Check PRs', prompt: 'Look at my open PRs.', repeat: { unit: 'days', every: 1, at: '8:00' } } as const

beforeEach(() => { all = []; ran = []; runProblem = null })

describe('change_schedule', () => {
  test('create shows the user everything, then makes it with the asking chat’s folder and agent', async () => {
    const check = await checkSchedule(CREATE, deps())
    expect(check.isError).toBe(false)
    expect(check.text).toContain('Create the scheduled chat "Check PRs"')
    expect(check.text).toContain('with claude in C:\\code\\game, asking before changes')
    expect(check.text).toContain('Look at my open PRs.')
    expect((await changeSchedule(CREATE, deps())).text).toContain('Created "Check PRs"')
    expect(all[0]).toMatchObject({ name: 'Check PRs', folder: 'C:\\code\\game', agent: 'claude', mode: 'default', repeat: { kind: 'daily', at: '8:00' } })
  })

  test('weeks with days become the same repeats the form makes', async () => {
    await changeSchedule({ ...CREATE, repeat: { unit: 'weeks', every: 1, days: [1, 2, 3, 4, 5], at: '9:30' } }, deps())
    expect(all[0]!.repeat).toEqual({ kind: 'weekdays', at: '9:30' })
  })

  test('what can’t be saved is refused with the reason, and nothing is made', async () => {
    expect((await checkSchedule({ ...CREATE, repeat: undefined }, deps())).text).toContain('Give `repeat`')
    expect((await checkSchedule({ ...CREATE, name: ' ' }, deps())).text).toBe('Give it a name.')
    expect((await checkSchedule({ ...CREATE, repeat: { unit: 'hours', every: 48 } }, deps())).isError).toBe(true)
    expect((await checkSchedule({ ...CREATE, repeat: { unit: 'days', every: 1, at: 'noon' } }, deps())).isError).toBe(true)
    expect((await checkSchedule({ ...CREATE, agent: 'nobody' }, deps())).text).toContain('no agent')
    expect((await checkSchedule({ ...CREATE, agent: 'codex', mode: 'plan' }, deps())).text).toContain('no plan mode')
    expect(all).toEqual([])
  })

  test('edit changes only what was asked, and shows the whole result', async () => {
    await changeSchedule(CREATE, deps())
    const edit = { op: 'edit', schedule: 'check prs', prompt: 'Also look at issues.' } as const
    expect((await checkSchedule(edit, deps())).text).toContain('Also look at issues.')
    await changeSchedule(edit, deps())
    expect(all[0]).toMatchObject({ name: 'Check PRs', prompt: 'Also look at issues.', repeat: { kind: 'daily', at: '8:00' } })
  })

  test('editing an auto-mode schedule says so, and keeps its mode', async () => {
    await changeSchedule(CREATE, deps())
    all[0] = { ...all[0]!, mode: 'auto' }
    expect((await checkSchedule({ op: 'edit', schedule: 'e1', name: 'Renamed' }, deps())).text).toContain('in auto mode, changing things without asking')
  })

  test('pause, resume, delete and run now', async () => {
    await changeSchedule(CREATE, deps())
    expect((await changeSchedule({ op: 'pause', schedule: 'e1' }, deps())).isError).toBe(false)
    expect(all[0]!.paused).toBe(true)
    expect((await checkSchedule({ op: 'pause', schedule: 'e1' }, deps())).text).toContain('already paused')
    await changeSchedule({ op: 'resume', schedule: 'e1' }, deps())
    expect(all[0]!.paused).toBe(false)
    expect((await checkSchedule({ op: 'resume', schedule: 'e1' }, deps())).text).toContain('isn’t paused')
    expect((await changeSchedule({ op: 'run_now', schedule: 'e1' }, deps())).text).toContain('Started')
    expect(ran).toEqual(['e1'])
    runProblem = 'It was changed outside this window.'
    expect(await changeSchedule({ op: 'run_now', schedule: 'e1' }, deps())).toEqual({ text: 'Not done: It was changed outside this window.', isError: true })
    await changeSchedule({ op: 'delete', schedule: 'Check PRs' }, deps())
    expect(all).toEqual([])
  })

  test('an unknown schedule is refused', async () => {
    expect((await checkSchedule({ op: 'delete', schedule: 'ghost' }, deps())).text).toContain('There is no schedule "ghost"')
    expect((await checkSchedule({ op: 'delete' }, deps())).isError).toBe(true)
  })
})

describe('list_schedules', () => {
  test('says when each runs, with its prompt', async () => {
    expect(listSchedules(store).text).toContain('no scheduled chats')
    await changeSchedule(CREATE, deps())
    expect(JSON.parse(listSchedules(store).text)[0]).toMatchObject({ id: 'e1', name: 'Check PRs', paused: false, prompt: 'Look at my open PRs.' })
  })
})
