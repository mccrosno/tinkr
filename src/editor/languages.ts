// The languages the editor knows: what each is called, which files it colors and where
// its grammar comes from. A grammar loads on demand, so the editor doesn't ship every one
// up front. Settings has a switch per language (prefs.languages); a language that is off
// shows its files as plain text. A plugin or a download can later add entries to this list.

import type { LanguageSupport } from '@codemirror/language'
import { StreamLanguage, type StreamParser } from '@codemirror/language'

type Loader = () => Promise<LanguageSupport>

export const LANGUAGE_GROUPS = ['Web', '.NET', 'Scripting', 'Compiled', 'Config and tooling'] as const
export type LanguageGroup = (typeof LANGUAGE_GROUPS)[number]

export interface LanguageEntry {
  id: string
  name: string
  group: LanguageGroup
  /** File extensions, lower case, without the dot. */
  extensions: string[]
  /** Whole file names such as "Dockerfile". */
  fileNames?: string[]
  /** On until the user switches it off. */
  defaultOn: boolean
  load: Loader
}

const js = (opts: { typescript?: boolean; jsx?: boolean }): Loader => async () => (await import('@codemirror/lang-javascript')).javascript(opts)
const html: Loader = async () => (await import('@codemirror/lang-html')).html()
const css: Loader = async () => (await import('@codemirror/lang-css')).css()

/** A grammar written for CodeMirror 5, wrapped so this editor can use it. */
const legacy =
  <T>(mode: () => Promise<T>, pick: (m: T) => StreamParser<unknown>): Loader =>
  async () => {
    const { LanguageSupport } = await import('@codemirror/language')
    return new LanguageSupport(StreamLanguage.define(pick(await mode())))
  }

const entry = (id: string, name: string, group: LanguageGroup, extensions: string[], defaultOn: boolean, load: Loader, fileNames?: string[]): LanguageEntry => ({ id, name, group, extensions, defaultOn, load, fileNames })

export const LANGUAGES: LanguageEntry[] = [
  entry('html', 'HTML', 'Web', ['html', 'htm', 'vue'], true, html),
  entry('css', 'CSS', 'Web', ['css', 'scss', 'less'], true, css),
  entry('javascript', 'JavaScript', 'Web', ['js', 'mjs', 'cjs', 'jsx'], true, js({ jsx: true })),
  entry('typescript', 'TypeScript', 'Web', ['ts', 'mts', 'cts', 'tsx'], true, js({ typescript: true, jsx: true })),
  entry('json', 'JSON', 'Web', ['json', 'jsonc'], true, async () => (await import('@codemirror/lang-json')).json()),
  entry('markdown', 'Markdown', 'Web', ['md', 'markdown'], true, async () => (await import('@codemirror/lang-markdown')).markdown()),
  entry('yaml', 'YAML', 'Web', ['yml', 'yaml'], true, async () => (await import('@codemirror/lang-yaml')).yaml()),
  entry('xml', 'XML', 'Web', ['xml', 'svg', 'csproj', 'config', 'props', 'targets', 'xaml'], true, async () => (await import('@codemirror/lang-xml')).xml()),
  entry('sql', 'SQL', 'Web', ['sql'], true, async () => (await import('@codemirror/lang-sql')).sql()),
  entry('php', 'PHP', 'Web', ['php'], true, async () => (await import('@codemirror/lang-php')).php()),

  entry('csharp', 'C#', '.NET', ['cs', 'csx'], true, legacy(() => import('@codemirror/legacy-modes/mode/clike'), (m) => m.csharp)),
  // Razor is HTML with C# inside; the HTML part is colored, the C# parts are not yet.
  entry('razor', 'Razor', '.NET', ['cshtml', 'razor'], true, html),
  entry('powershell', 'PowerShell', '.NET', ['ps1', 'psm1', 'psd1'], true, legacy(() => import('@codemirror/legacy-modes/mode/powershell'), (m) => m.powerShell)),

  entry('python', 'Python', 'Scripting', ['py', 'pyw'], true, async () => (await import('@codemirror/lang-python')).python()),
  entry('shell', 'Shell', 'Scripting', ['sh', 'bash', 'zsh'], false, legacy(() => import('@codemirror/legacy-modes/mode/shell'), (m) => m.shell)),
  entry('ruby', 'Ruby', 'Scripting', ['rb'], false, legacy(() => import('@codemirror/legacy-modes/mode/ruby'), (m) => m.ruby)),
  entry('lua', 'Lua', 'Scripting', ['lua'], false, legacy(() => import('@codemirror/legacy-modes/mode/lua'), (m) => m.lua)),

  entry('java', 'Java', 'Compiled', ['java'], false, async () => (await import('@codemirror/lang-java')).java()),
  entry('kotlin', 'Kotlin', 'Compiled', ['kt', 'kts'], false, legacy(() => import('@codemirror/legacy-modes/mode/clike'), (m) => m.kotlin)),
  entry('c', 'C', 'Compiled', ['c', 'h'], false, async () => (await import('@codemirror/lang-cpp')).cpp()),
  entry('cpp', 'C++', 'Compiled', ['cpp', 'cc', 'cxx', 'hpp', 'hh'], false, async () => (await import('@codemirror/lang-cpp')).cpp()),
  entry('rust', 'Rust', 'Compiled', ['rs'], true, async () => (await import('@codemirror/lang-rust')).rust()),
  entry('go', 'Go', 'Compiled', ['go'], false, legacy(() => import('@codemirror/legacy-modes/mode/go'), (m) => m.go)),

  entry('toml', 'TOML', 'Config and tooling', ['toml'], false, legacy(() => import('@codemirror/legacy-modes/mode/toml'), (m) => m.toml)),
  entry('dockerfile', 'Dockerfile', 'Config and tooling', ['dockerfile'], false, legacy(() => import('@codemirror/legacy-modes/mode/dockerfile'), (m) => m.dockerFile), ['dockerfile']),
  entry('properties', 'INI / properties', 'Config and tooling', ['ini', 'properties', 'env'], false, legacy(() => import('@codemirror/legacy-modes/mode/properties'), (m) => m.properties), ['.env']),
  entry('diff', 'Diff', 'Config and tooling', ['diff', 'patch'], false, legacy(() => import('@codemirror/legacy-modes/mode/diff'), (m) => m.diff)),
]

const byId = new Map(LANGUAGES.map((l) => [l.id, l]))
// Where two languages share an extension, the first one listed wins.
const byExtension = new Map<string, LanguageEntry>()
const byName = new Map<string, LanguageEntry>()
for (const l of LANGUAGES) {
  for (const e of l.extensions) if (!byExtension.has(e)) byExtension.set(e, l)
  for (const n of l.fileNames ?? []) byName.set(n, l)
}

/** The ids switched on until someone changes them. */
export const DEFAULT_LANGUAGES = LANGUAGES.filter((l) => l.defaultOn).map((l) => l.id)

export const languageById = (id: string) => byId.get(id)

/** The language of a file, from its name, ignoring the switches. */
export function entryOf(fileName: string): LanguageEntry | undefined {
  const name = fileName.slice(Math.max(fileName.lastIndexOf('/'), fileName.lastIndexOf('\\')) + 1).toLowerCase()
  return byName.get(name) ?? byExtension.get(extension(name))
}

/** Language id for a file name, or 'text'. */
export function languageOf(fileName: string): string {
  return entryOf(fileName)?.id ?? 'text'
}

/**
 * Load the CodeMirror language for a file, or null for plain text. `isOn` tells whether a
 * language's switch is on; by default every language is.
 */
export async function loadLanguage(fileName: string, isOn: (id: string) => boolean = () => true): Promise<LanguageSupport | null> {
  const found = entryOf(fileName)
  return found && isOn(found.id) ? found.load() : null
}

/** A language's grammar by id (for a language chosen by hand), or null for 'text' or an unknown id. */
export async function loadLanguageById(id: string): Promise<LanguageSupport | null> {
  return (await byId.get(id)?.load()) ?? null
}

/** What the status bar calls a language id. */
export const languageName = (id: string) => byId.get(id)?.name ?? 'Plain text'

function extension(fileName: string) {
  const dot = fileName.lastIndexOf('.')
  return dot > 0 ? fileName.slice(dot + 1).toLowerCase() : ''
}
