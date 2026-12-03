// Plugins' background tasks: the rules both sides apply. The app checks plugin.json and
// what a plugin asks for; the sidecar checks again before it touches a file. No imports,
// so both can use it.

/** The tools a background run may be given. All of them only read. */
export const BACKGROUND_TOOLS = ['Read', 'Glob', 'Grep'] as const

/** Stands for the folder of the plugin a run is about, at the start of every pattern. */
export const PLUGIN_ROOT = '<plugin>/'

/** Where `writeFile` may write, so one plugin can't change another's code. */
export const DATA_FOLDER = '.tinkr/'

/** The biggest file `readFile` returns or `writeFile` takes, in characters. */
export const MAX_BACKGROUND_FILE = 1024 * 1024

/**
 * A plain path inside a plugin's folder: forward slashes, no "." or ".." parts, no drive
 * or stream colons, and no part ending in a dot or space (Windows drops those, so
 * "..  " would mean something else on disk than it says).
 */
export function isSafeRelativePath(path: string): boolean {
  if (!path || path.length > 400 || /[\\:\0]/.test(path)) return false
  return path.split('/').every((part) => part !== '' && !/[. ]$/.test(part))
}

/**
 * Does `path` (relative to the plugin's folder) match one of `patterns` ("<plugin>/...")?
 * `*` is any run of characters within one part; `**` is any number of parts.
 */
export function matchesPattern(path: string, patterns: readonly string[]): boolean {
  if (!isSafeRelativePath(path)) return false
  return patterns.some((pattern) => pattern.startsWith(PLUGIN_ROOT) && matchParts(pattern.slice(PLUGIN_ROOT.length).split('/'), path.split('/')))
}

function matchParts(pattern: string[], path: string[]): boolean {
  if (!pattern.length) return !path.length
  const [first, ...rest] = pattern
  // Try every number of parts, none and all included.
  if (first === '**') return [...path.keys(), path.length].some((i) => matchParts(rest, path.slice(i)))
  if (!path.length) return false
  const part = new RegExp(`^${first.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`)
  return part.test(path[0]) && matchParts(rest, path.slice(1))
}
