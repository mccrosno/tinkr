// A project's run commands (the title bar's ▷): kept in Tinkr's settings.json under
// `run.commands`, by project folder, and never read from the project itself, so cloning a
// repository can't bring a command with it.
//
// Only the user adds or runs them. Keep them out of `settingsCatalog.ts` (agents'
// `change_setting`), out of the command registry (plugins can execute commands) and out of
// the plugin API.

import { useLayout } from '../stores/layout'
import { useSettings } from '../stores/settings'
import { useTerminal } from '../stores/terminal'
import { samePath } from '../workspace/fs'

export interface RunCommand {
  name: string
  /** One command a line; each line runs in a terminal tab of its own. */
  command: string
}

export interface ProjectCommands {
  /** Run in a fresh copy of the project (a new git worktree). Empty = none. */
  setup: string
  commands: RunCommand[]
}

/** folder -> its commands. */
const KEY = 'run.commands'
/** A worktree's folder -> the project whose commands it shares. */
const SHARED_KEY = 'run.shared'

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
/** A name or Setup is one line: a command typed into the shell would run early at a break. */
const line = (v: unknown) => (typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').trim() : '')

/** The commands of one entry, without blank lines. */
export const commandLines = (command: string) => command.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean)

/** What was saved or typed, with anything unusable dropped. A command without a name is named after itself. */
export function cleanCommands(value: unknown): ProjectCommands {
  const v = isRecord(value) ? value : {}
  const list = Array.isArray(v.commands) ? v.commands : []
  const commands = list.flatMap((item: unknown) => {
    const lines = isRecord(item) && typeof item.command === 'string' ? commandLines(item.command) : []
    return lines.length ? [{ name: line((item as Record<string, unknown>).name) || lines[0]!, command: lines.join('\n') }] : []
  })
  return { setup: line(v.setup), commands }
}

function table(key: string): Record<string, unknown> {
  const v = useSettings().appValue<unknown>(key, {})
  return isRecord(v) ? v : {}
}

/** The entry for this folder, however its path is spelled. */
const entryFor = (entries: Record<string, unknown>, folder: string) => Object.keys(entries).find((k) => samePath(k, folder))

/** Whose commands `folder` uses: its own, or those of the project it was made from. */
export function commandsOwner(folder: string): string {
  const shared = table(SHARED_KEY)
  const key = entryFor(shared, folder)
  const source = key === undefined ? undefined : shared[key]
  return typeof source === 'string' && source ? source : folder
}

export function projectCommands(folder: string): ProjectCommands {
  const all = table(KEY)
  const key = entryFor(all, commandsOwner(folder))
  return cleanCommands(key === undefined ? undefined : all[key])
}

export function saveProjectCommands(folder: string, value: ProjectCommands) {
  const owner = commandsOwner(folder)
  const all = { ...table(KEY) }
  const old = entryFor(all, owner)
  if (old !== undefined) delete all[old]
  const clean = cleanCommands(value)
  if (clean.setup || clean.commands.length) all[owner] = clean
  useSettings().setAppValue(KEY, Object.keys(all).length ? all : undefined)
}

/** Make `folder` (a new worktree of `source`) use the source project's commands. */
export function shareCommands(source: string, folder: string) {
  const owner = commandsOwner(source)
  const shared = { ...table(SHARED_KEY) }
  const old = entryFor(shared, folder)
  if (old !== undefined) delete shared[old]
  if (!samePath(owner, folder)) shared[folder] = owner
  useSettings().setAppValue(SHARED_KEY, Object.keys(shared).length ? shared : undefined)
}

/**
 * Run `command` in a new terminal tab titled `name`, working in `folder`. It's sent only
 * once the shell has started. Resolves with the tab's key; rejects if the shell couldn't
 * start or the tab was closed first.
 */
export async function runInTerminal(folder: string, name: string, command: string): Promise<number> {
  const terminal = useTerminal()
  const key = terminal.create(folder, name)
  // The shell starts when the tab's view mounts, so the panel has to be on screen.
  useLayout().show('terminal')
  await terminal.whenStarted(key)
  terminal.write(key, `${command}\r`)
  return key
}

/**
 * Run an entry: each of its lines in its own tab, one after another's shell has started
 * (a tab's shell starts when it is shown), without waiting for the command to finish.
 */
export async function runEntry(folder: string, { name, command }: RunCommand): Promise<void> {
  const lines = commandLines(command)
  for (const [i, text] of lines.entries()) await runInTerminal(folder, lines.length > 1 ? `${name} ${i + 1}` : name, text)
}

/**
 * For a new worktree: `folder` shares `source`'s commands from now on, and the source's
 * Setup command is run in it. Resolves with the terminal tab's key, or null if the
 * project has no Setup command.
 */
export async function runSetup(source: string, folder: string, name = 'Setup'): Promise<number | null> {
  shareCommands(source, folder)
  const { setup } = projectCommands(source)
  return setup ? runInTerminal(folder, name, setup) : null
}

/** A worktree that is gone stops sharing its project's commands. */
export function unshareCommands(folder: string) {
  const shared = { ...table(SHARED_KEY) }
  const old = entryFor(shared, folder)
  if (old === undefined) return
  delete shared[old]
  useSettings().setAppValue(SHARED_KEY, Object.keys(shared).length ? shared : undefined)
}
