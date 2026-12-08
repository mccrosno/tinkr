// Scheduled chats (SPEC.md "Scheduled chats"): the entries, kept in settings.json under
// `schedule.entries`, and the scheduler that starts their chats while Tinkr is open.
//
// Only the user makes or changes an entry, in the Scheduled panel. The key stays out of
// `settingsCatalog.ts`, so `change_setting` can't reach it; agents can't edit settings.json
// (`decide`); plugins only have their own settings; and nothing is read from a project.
// settings.json can still be changed on disk while Tinkr runs (by hand, by another copy of
// Tinkr, or by a command an agent runs), so an entry that changed that way isn't run by
// this copy until the user allows it here. What is in the file at startup counts as the
// user's, as for the rest of settings.json.

import { prefs } from '../app/preferences'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { mkdir } from '@tauri-apps/plugin-fs'
import { configDir } from '../app/configFolder'
import { cleanEntries, cleanEntry, fingerprint, newEntryId, type ScheduleDraft, type ScheduleEntry } from '../app/schedule'
import { fileClaims, Scheduler, TICK_MS, type RunResult, type SchedulerHost } from '../app/scheduler'
import { joinPath, tauriFs } from '../workspace/fs'
import { useChat } from './chat'
import { useNotifications } from './notifications'
import { usePlugins } from './plugins'
import { useSettings } from './settings'

export const KEY_SCHEDULE = 'schedule.entries'

/** "Check my open PRs · Dec 8": a run's chat title. */
export function runTitle(name: string, at: number) {
  return `${name} · ${new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
}

export const useSchedules = defineStore('schedules', () => {
  const settings = useSettings()
  /** The time the list was last drawn against, for "next" (moves on with each look). */
  const now = ref(Date.now())
  const all = computed(() => cleanEntries(settings.appValue<unknown>(KEY_SCHEDULE, [])))
  /** Fingerprints of entries as the user made them, or as they were at startup. */
  const trusted = ref(new Set<string>())
  /** What each entry's last run came to, in this copy. */
  const results = ref<Record<string, RunResult>>({})
  /** Why scheduling is off, if it is. */
  const problem = ref('')
  /** The entry the panel's form is open on; 'new' for a new one (the header's +). */
  const editing = ref<string | null>(null)
  let scheduler: Scheduler | null = null
  let started = false

  const isTrusted = (e: ScheduleEntry) => trusted.value.has(fingerprint(e))
  const trust = (e: ScheduleEntry) => (trusted.value = new Set([...trusted.value, fingerprint(e)]))

  function save(list: ScheduleEntry[]) {
    settings.setAppValue(KEY_SCHEDULE, list.length ? list : undefined)
  }

  /** A new entry from the form. Returns it, or null if the form's values can't be used. */
  function add(draft: ScheduleDraft): ScheduleEntry | null {
    const entry = cleanEntry({ ...draft, id: newEntryId(), paused: false, since: Date.now() })
    if (!entry) return null
    trust(entry)
    save([...all.value, entry])
    return entry
  }

  /** Change an entry. A new schedule counts from now, so it doesn't run at once for a time gone by. */
  function update(id: string, draft: ScheduleDraft): ScheduleEntry | null {
    const old = all.value.find((e) => e.id === id)
    if (!old) return null
    const sameRepeat = JSON.stringify(old.repeat) === JSON.stringify(draft.repeat)
    const entry = cleanEntry({ ...old, ...draft, id, since: sameRepeat ? old.since : Date.now() })
    if (!entry) return null
    trust(entry)
    save(all.value.map((e) => (e.id === id ? entry : e)))
    return entry
  }

  /** Pause or resume. Resuming doesn't catch up on what was missed while paused. */
  function setPaused(id: string, paused: boolean) {
    save(all.value.map((e) => (e.id === id ? { ...e, paused, since: paused ? e.since : Date.now() } : e)))
  }

  function remove(id: string) {
    save(all.value.filter((e) => e.id !== id))
    const { [id]: _gone, ...rest } = results.value
    results.value = rest
  }

  /** The user looked at an entry changed outside this window and lets it run. */
  function allow(id: string) {
    const entry = all.value.find((e) => e.id === id)
    if (entry) trust(entry)
  }

  /**
   * Is a chat of this entry working? Only the chats count: the scheduler lets its lock go
   * when this says no, so counting the lock here would hold it for ever.
   */
  const running = (id: string) => useChat().scheduledRunning(id)

  async function runNow(id: string): Promise<string | null> {
    const entry = all.value.find((e) => e.id === id)
    if (!entry) return 'It was deleted.'
    if (!scheduler) return problem.value || 'Scheduling has not started yet.'
    if (!isTrusted(entry)) return 'It was changed outside this window. Check it, then choose Allow.'
    return scheduler.runNow(entry)
  }

  /** Open the chat of an entry's last run, if this copy started one. */
  async function openLast(id: string) {
    const result = results.value[id]
    if (result?.kind !== 'started') return false
    const session = useChat().scheduledSession(result.chat)
    if (!session) return false
    await useChat().reveal(session)
    return true
  }

  function report(id: string, result: RunResult) {
    results.value = { ...results.value, [id]: result }
    const entry = all.value.find((e) => e.id === id)
    if (result.kind === 'started' || !entry) return
    useNotifications().show({ level: result.kind === 'failed' ? 'error' : 'warn', title: `Scheduled: ${entry.name}`, text: result.text })
  }

  /** Start looking, once settings.json has been read. Testing gives its own host. */
  function start(host?: Partial<SchedulerHost>) {
    if (started) return
    started = true
    for (const e of all.value) trust(e)
    const chat = useChat()
    const dir = configDir()
    if (!dir && !host?.claims) {
      problem.value = 'Scheduled chats are off: the config folder could not be opened.'
      return
    }
    const instance = crypto.randomUUID()
    const fsForClaims = { ...tauriFs, mkdir: (path: string) => mkdir(path, { recursive: true }) }
    scheduler = new Scheduler({
      now: () => Date.now(),
      entries: () => all.value.filter(isTrusted),
      claims: host?.claims ?? fileClaims(fsForClaims, joinPath(dir!, 'schedule'), instance, () => Date.now()),
      ready: () => chat.connection === 'connected',
      running,
      runningCount: () => chat.scheduledCount(),
      maxRunning: () => prefs.scheduledMaxRunning.get(),
      folderExists: (path) => invoke<boolean>('folder_exists', { path }),
      start: (entry) => chat.startScheduled({ entryId: entry.id, title: runTitle(entry.name, Date.now()), prompt: entry.prompt, folder: entry.folder, agent: entry.agent, model: entry.model, mode: entry.mode }),
      report,
      log: (text) => usePlugins().addLog('tinkr', 'warn', text),
      ...host,
    })
    const look = () => {
      now.value = Date.now()
      void scheduler?.tick()
    }
    setInterval(look, TICK_MS)
    // Back from sleep or from behind other windows: look at once rather than at the next beat.
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && look())
    window.addEventListener('focus', look)
    window.addEventListener('online', look)
    window.addEventListener('beforeunload', () => void scheduler?.stop())
    look()
  }

  const entries = computed(() => all.value)
  return { entries, editing, results, problem, now, isTrusted, add, update, setPaused, remove, allow, running, runNow, openLast, start }
})
