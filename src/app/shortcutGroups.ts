// The keyboard shortcuts in Settings, sorted into areas. A built-in's area follows from the
// command's id; a plugin on disk gets one of its own.

/** Id prefixes (or whole ids) and the area they belong to; the first that fits wins. */
const AREAS: [string, string][] = [
  ['view.search', 'Search'],
  ['view.replace', 'Search'],
  ['chat.', 'Chat'],
  ['editor.', 'Editor'],
  ['terminal.', 'Terminal'],
  ['browser.', 'Browser'],
  ['capture.', 'Window view'],
  ['workspace.', 'Folders and files'],
  ['file.', 'Folders and files'],
  ['view.', 'Panels and layout'],
  ['panel.', 'Panels and layout'],
  ['layout.', 'Panels and layout'],
  ['plugins.', 'Plugins'],
]
const ORDER = ['General', 'Chat', 'Editor', 'Terminal', 'Search', 'Browser', 'Window view', 'Folders and files', 'Panels and layout', 'Plugins']

export interface ShortcutGroup<T> {
  name: string
  rows: (T & { short: string })[]
}

/** `pluginName` gives the name of a plugin on disk, or undefined for a built-in. */
export function groupShortcuts<T extends { id: string; title: string; plugin: string }>(list: readonly T[], pluginName: (plugin: string) => string | undefined): ShortcutGroup<T>[] {
  const groups = new Map<string, ShortcutGroup<T>['rows']>()
  for (const s of list) {
    const own = pluginName(s.plugin)
    const name = own ?? AREAS.find(([start]) => s.id.startsWith(start))?.[1] ?? 'General'
    // "Editor: save the file" under Editor needs no "Editor:".
    const rest = s.title.startsWith(`${name}: `) ? s.title.slice(name.length + 2) : s.title.replace(/^View: /, '')
    const short = rest.charAt(0).toUpperCase() + rest.slice(1)
    if (!groups.has(name)) groups.set(name, [])
    groups.get(name)!.push({ ...s, short })
  }
  const rank = (name: string) => (ORDER.includes(name) ? ORDER.indexOf(name) : ORDER.length)
  return [...groups]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([name, rows]) => ({ name, rows: rows.sort((a, b) => a.short.localeCompare(b.short, undefined, { numeric: true })) }))
}
