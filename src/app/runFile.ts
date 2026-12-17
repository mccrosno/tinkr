// "Run this file" (the editor's ▷, Ctrl+F5): which command runs the file in front, and putting its name into that command safely.
//
// The command comes from a table of what each file ending runs with (`python {file}`), which the user can change in "Edit commands…"
// (kept in Tinkr's settings.json under `run.fileCommands`, never read from the project, so cloning a repository can't bring one along).
// `{file}` is the file's path, `{dir}` its folder, `{name}` its name without the ending; each is quoted for the shell the terminal started,
// so a path with spaces, `$` or quotes in it stays one word. Nothing here runs a command: `runFile` hands it to `runInTerminal`.

import { host } from '../host'
import { useEditor } from '../stores/editor'
import { useSettings } from '../stores/settings'
import { useLayout } from '../stores/layout'
import { useTerminal } from '../stores/terminal'
import { baseName, parentOf } from '../workspace/fs'

/** The settings key: file ending (lower case, no dot) -> command template. */
export const FILE_COMMANDS_KEY = 'run.fileCommands'

export type ShellFamily = 'powershell' | 'cmd' | 'posix'

/** What a shell's short name (`pwsh`, `bash`...) means for quoting. */
export function shellFamily(shell: string): ShellFamily {
  const name = shell.toLowerCase().replace(/\.exe$/, '')
  if (name === 'pwsh' || name === 'powershell') return 'powershell'
  if (name === 'cmd') return 'cmd'
  return 'posix'
}

/**
 * `text` as one word for the shell, or null if that shell has no safe way to say it.
 * PowerShell and POSIX shells have single quotes that keep everything literal; cmd only has double quotes, inside which `%` still expands.
 */
export function quoteFor(family: ShellFamily, text: string): string | null {
  if (/[\r\n\0]/.test(text)) return null
  if (family === 'powershell') return `'${text.replace(/'/g, "''")}'`
  if (family === 'cmd') return /["%^]/.test(text) ? null : `"${text}"`
  return `'${text.replace(/'/g, `'\\''`)}'`
}

const windows = () => typeof navigator !== 'undefined' && /windows/i.test(navigator.userAgent)

/** What each file ending runs with unless the user said otherwise. A ending can be given a command in "Edit commands…" too. */
export function defaultFileCommands(onWindows = windows()): Record<string, string> {
  const python = onWindows ? 'python' : 'python3'
  return {
    py: `${python} {file}`,
    js: 'node {file}',
    mjs: 'node {file}',
    cjs: 'node {file}',
    // Node only runs TypeScript itself from 22.18 on; `tsx` works with any Node.
    ts: 'npx --yes tsx {file}',
    mts: 'npx --yes tsx {file}',
    cts: 'npx --yes tsx {file}',
    jsx: 'npx --yes tsx {file}',
    tsx: 'npx --yes tsx {file}',
    // A file that belongs to a project runs the project instead (see `PROJECT_COMMANDS`); a lone file runs as a .NET file-based app.
    cs: 'dotnet run {file}',
    go: 'go run {file}',
    rs: 'cargo run',
    java: 'java {file}',
    rb: 'ruby {file}',
    php: 'php {file}',
    lua: 'lua {file}',
    pl: 'perl {file}',
    r: 'Rscript {file}',
    dart: 'dart run {file}',
    swift: 'swift {file}',
    gd: 'godot --headless --script {file}',
    sh: 'bash {file}',
    bash: 'bash {file}',
    zsh: 'zsh {file}',
    ps1: onWindows ? 'powershell -NoProfile -ExecutionPolicy Bypass -File {file}' : 'pwsh -NoProfile -File {file}',
    // A quoted name alone is only text to PowerShell: `cmd /c` runs it.
    bat: 'cmd /c {file}',
    cmd: 'cmd /c {file}',
  }
}

/** What runs a file that belongs to a project, unless the user gave its ending a command of their own: the project, not the lone file. */
export const PROJECT_COMMANDS: Record<string, string> = { cs: 'dotnet run', rs: 'cargo run' }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** The user's own commands, without anything unusable. An empty command for an ending means "this ending can't be run" (it hides the button). */
export function cleanFileCommands(value: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!isRecord(value)) return out
  for (const [ext, command] of Object.entries(value)) {
    const key = ext.trim().replace(/^\./, '').toLowerCase()
    if (key && /^[a-z0-9_+-]+$/.test(key) && typeof command === 'string') out[key] = command.replace(/[\r\n]+/g, ' ').trim()
  }
  return out
}

export const userFileCommands = () => cleanFileCommands(useSettings().appValue<unknown>(FILE_COMMANDS_KEY, {}))

export function saveFileCommands(value: Record<string, string>) {
  const clean = cleanFileCommands(value)
  const defaults = defaultFileCommands()
  // Only what differs from the table is kept, so the table can improve without leaving stale copies behind.
  const changed = Object.fromEntries(Object.entries(clean).filter(([ext, command]) => defaults[ext] !== command))
  useSettings().setAppValue(FILE_COMMANDS_KEY, Object.keys(changed).length ? changed : undefined)
}

export const fileEnding = (path: string) => {
  const name = baseName(path)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/** The template for a file, or null when its ending has none (or the user emptied it). */
export function templateFor(path: string, user: Record<string, string> = userFileCommands(), defaults = defaultFileCommands()): string | null {
  const ending = fileEnding(path)
  if (!ending) return null
  const template = ending in user ? user[ending] : defaults[ending]
  return template ? template : null
}

export const canRunFile = (path: string) => templateFor(path) !== null

/** Fills in a template. Null if a name in it can't be said to this shell. */
export function fillTemplate(template: string, path: string, family: ShellFamily): string | null {
  const name = baseName(path)
  const dot = name.lastIndexOf('.')
  const parts: Record<string, string> = { file: path, dir: parentOf(path), name: dot > 0 ? name.slice(0, dot) : name }
  let failed = false
  const text = template.replace(/\{(file|dir|name)\}/g, (_, key: string) => {
    const quoted = quoteFor(family, parts[key]!)
    if (quoted === null) failed = true
    return quoted ?? ''
  })
  return failed ? null : text
}

/**
 * Where the run starts. A C# file runs from the project it belongs to (the nearest folder up the tree with a `.csproj`), and a Rust file
 * from its `Cargo.toml`'s folder, so what the file imports is found; other files run in their own folder. `project` says it was found.
 */
export async function runFolderFor(path: string, root: string | null): Promise<{ folder: string; project: boolean }> {
  const found = await projectFolder(path, root)
  return found ? { folder: found, project: true } : { folder: parentOf(path), project: false }
}

const PROJECT_MARKERS: Record<string, RegExp> = { cs: /\.csproj$/i, rs: /^Cargo\.toml$/ }

async function projectFolder(path: string, root: string | null): Promise<string | null> {
  const marker = PROJECT_MARKERS[fileEnding(path)]
  if (!marker) return null
  let dir = parentOf(path)
  for (let i = 0; i < 12; i++) {
    try {
      const entries = await host.fs.readDir({ path: dir })
      if (entries.some((e) => e.isFile && marker.test(e.name))) return dir
    } catch {
      return null
    }
    if (root && dir === root) return null
    const up = parentOf(dir)
    if (!up || up === dir) return null
    dir = up
  }
  return null
}

/** The command for `path`, as it will be typed into a shell of this family; null when the file can't be run or its name can't be quoted. */
export function commandForFile(path: string, family: ShellFamily, user = userFileCommands(), defaults = defaultFileCommands()): string | null {
  const template = templateFor(path, user, defaults)
  return template ? fillTemplate(template, path, family) : null
}

/**
 * Runs the file in front (saving it first if it has unsaved changes, because the program reads the file from disk) in a terminal tab
 * named after it. Resolves with the tab's key. Rejects with a sentence for the user if the file can't be run.
 */
export async function runFile(path: string, root: string | null): Promise<number> {
  let template = templateFor(path)
  if (!template) throw new Error(`Tinkr doesn't know how to run .${fileEnding(path) || 'this kind of'} files yet. Add a command for them in Edit commands.`)
  const editor = useEditor()
  const tab = editor.tabs.find((t) => t.path === path)
  if (tab && editor.isDirty(tab)) await editor.save(path)
  const { folder, project } = await runFolderFor(path, root)
  const ending = fileEnding(path)
  if (project && PROJECT_COMMANDS[ending] && !(ending in userFileCommands())) template = PROJECT_COMMANDS[ending]!
  const terminal = useTerminal()
  // The tab's shell decides how the file's name is quoted, and it's only known once the shell has started.
  const key = terminal.create(folder, baseName(path))
  useLayout().show('terminal')
  const started = await terminal.whenStarted(key)
  const command = fillTemplate(template, path, shellFamily(started.shell))
  if (command === null) {
    terminal.close(key)
    throw new Error(`The name of ${baseName(path)} has characters that ${started.shell} can't take safely in a command. Rename the file, or run it yourself.`)
  }
  terminal.write(key, `${command}\r`)
  return key
}
