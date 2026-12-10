// File access used by the workspace and editor. The real implementation goes through
// Tauri's fs plugin (Rust-backed and limited to opened project folders); tests use a fake.

import { mkdir, readDir, readFile, readTextFile, remove, rename, stat, watchImmediate, writeFile, writeTextFile } from '@tauri-apps/plugin-fs'

export interface DirEntry {
  name: string
  path: string
  isDir: boolean
}

export interface FileSystem {
  readDir(dir: string): Promise<DirEntry[]>
  readText(path: string): Promise<string>
  /** The file as it is on disk, for rewriting it without changing what it wasn't asked to. */
  readBytes(path: string): Promise<Uint8Array>
  writeText(path: string, text: string): Promise<void>
  /** Write a file that isn't text (a saved picture). */
  writeBytes(path: string, bytes: Uint8Array): Promise<void>
  /** Make an empty file; rejects if anything is already there. */
  createFile(path: string): Promise<void>
  /** Make a folder in an existing one; rejects if anything is already there. */
  createDir(path: string): Promise<void>
  /** Make a folder and any missing above it; fine if it's there already. */
  ensureDir(path: string): Promise<void>
  /** Move a file or folder, replacing a file already at `to`. */
  rename(from: string, to: string): Promise<void>
  /** Delete a file (rejecting a file Claude created). */
  remove(path: string): Promise<void>
  size(path: string): Promise<number>
  /** Watch a folder recursively. The callback gets changed paths (debounced). Returns an unwatch function. */
  watch(root: string, onChange: (paths: string[]) => void): Promise<() => void>
}

/** Join with the separator the root already uses, so Windows paths stay `C:\a\b`. */
export function joinPath(dir: string, name: string) {
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/'
  return dir.endsWith(sep) ? dir + name : dir + sep + name
}

export function parentOf(path: string) {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return i > 0 ? path.slice(0, i) : path
}

export function baseName(path: string) {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
}

/** Compare paths the way the OS would (case-insensitive and either slash on Windows). */
export function samePath(a: string, b: string) {
  // Windows paths have a drive letter (C:) or backslashes; they ignore case and slash style.
  const isWindows = (p: string) => /^[a-zA-Z]:/.test(p) || p.includes('\\')
  const norm = (p: string) => (isWindows(p) ? p.replace(/\//g, '\\').toLowerCase() : p).replace(/[\\/]+$/, '')
  return norm(a) === norm(b)
}

/**
 * `path` relative to `root` with forward slashes ("src/a.ts"), or `path` unchanged if
 * it isn't inside `root`. Inside means "starts with root, then a separator", so /p2
 * isn't inside /p.
 */
export function relativeTo(root: string | null, path: string) {
  const r = root?.replace(/[\\/]+$/, '')
  const inside = r && samePath(path.slice(0, r.length), r) && /[\\/]/.test(path[r.length] ?? '')
  return inside ? path.slice(r.length + 1).replaceAll('\\', '/') : path
}

export /** Is `path` the folder `root` or inside it? Either slash, any case on Windows (like `samePath`). */
function isInside(path: string, root: string) {
  return samePath(path, root) || relativeTo(root, path) !== path
}

/** How long changed paths are collected before they're reported together. */
export const WATCH_BATCH_MS = 150

/**
 * Collect changed paths and report them together, each once. The wait starts at the first
 * change and isn't restarted by later ones, so a folder that never goes quiet (a running
 * build) is still reported. `stop` drops whatever hasn't been reported.
 */
export function batchPaths(onChange: (paths: string[]) => void, ms = WATCH_BATCH_MS) {
  const waiting = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    add(paths: string[]) {
      for (const p of paths) waiting.add(p)
      if (!waiting.size || timer !== undefined) return
      timer = setTimeout(() => {
        const batch = [...waiting]
        waiting.clear()
        timer = undefined
        onChange(batch)
      }, ms)
    },
    stop() {
      clearTimeout(timer)
      timer = undefined
      waiting.clear()
    },
  }
}

export const tauriFs: FileSystem = {
  async readDir(dir) {
    const entries = await readDir(dir)
    return entries.map((e) => ({ name: e.name, path: joinPath(dir, e.name), isDir: e.isDirectory }))
  },
  readText: (path) => readTextFile(path),
  readBytes: (path) => readFile(path),
  writeText: (path, text) => writeTextFile(path, text),
  writeBytes: (path, bytes) => writeFile(path, bytes),
  remove: (path) => remove(path),
  createFile: (path) => writeTextFile(path, '', { createNew: true }),
  createDir: (path) => mkdir(path),
  ensureDir: (path) => mkdir(path, { recursive: true }),
  rename: (from, to) => rename(from, to),
  async size(path) {
    return (await stat(path)).size
  },
  async watch(root, onChange) {
    // Not the plugin's `watch` with `delayMs`: on Windows and macOS that first visits every
    // file under `root` (to follow renames), which takes seconds in a big project. So the
    // events come one at a time and are batched here.
    const batch = batchPaths(onChange)
    const unwatch = await watchImmediate(
      root,
      (event) => {
        // Linux also reports files being opened and read. Those aren't changes, and
        // reloading a folder reads it, so passing them on would loop.
        if (typeof event.type === 'object' && 'access' in event.type) return
        batch.add(event.paths)
      },
      { recursive: true },
    )
    return () => {
      batch.stop()
      unwatch()
    }
  },
}
