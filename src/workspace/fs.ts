// File access used by the workspace and editor. The real implementation goes through
// the host (the main process, limited to opened project folders); tests use a fake.

import { host, openStream } from '../host'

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
  /**
   * Watch a folder recursively. The callback gets changed paths (debounced). Returns an unwatch
   * function. `skip` is folders whose contents aren't watched (see `UNWATCHED` in tree.ts).
   */
  watch(root: string, onChange: (paths: string[]) => void, skip?: string[]): Promise<() => void>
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

export const hostFs: FileSystem = {
  async readDir(dir) {
    const entries = await host.fs.readDir({ path: dir })
    return entries.map((e) => ({ name: e.name, path: joinPath(dir, e.name), isDir: e.isDirectory }))
  },
  readText: (path) => host.fs.readText({ path }),
  readBytes: (path) => host.fs.readFile({ path }),
  writeText: (path, text) => host.fs.writeFile({ path, data: text }),
  writeBytes: (path, bytes) => host.fs.writeFile({ path, data: bytes }),
  remove: (path) => host.fs.remove({ path }),
  createFile: (path) => host.fs.writeFile({ path, data: '', createNew: true }),
  createDir: (path) => host.fs.mkdir({ path }),
  ensureDir: (path) => host.fs.mkdir({ path, recursive: true }),
  rename: (from, to) => host.fs.rename({ from, to }),
  async size(path) {
    return (await host.fs.stat({ path })).size
  },
  async watch(root, onChange, skip) {
    // Not the plugin's `watch` with `delayMs`: on Windows and macOS that first visits every
    // file under `root` (to follow renames), which takes seconds in a big project. So the
    // events are batched here.
    const batch = batchPaths(onChange)
    const stream = openStream('fs.watch', (event) => {
      // Linux also reports files being opened and read. Those aren't changes, and
      // reloading a folder reads it, so passing them on would loop.
      if (typeof event.type === 'object' && 'access' in event.type) return
      batch.add(event.paths)
    })
    let id: number
    try {
      id = await host.fs.watch({ paths: [root], recursive: true, stream: stream.id, skip })
    } catch (e) {
      stream.close()
      throw e
    }
    return () => {
      batch.stop()
      stream.close()
      host.fs.unwatch({ id }).catch(() => {})
    }
  },
}
