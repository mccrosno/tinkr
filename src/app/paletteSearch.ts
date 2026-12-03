// Finding project files and past chats for the command palette.
//
// The project is walked once each time the palette opens; typing then filters that list.

import { baseName, relativeTo, type FileSystem } from '../workspace/fs'

/** Folders that hold downloaded or built files, not the project's own. */
const SKIP_DIRS = new Set(['node_modules', '.git', 'target', 'dist', 'build', '.next', 'bin', 'obj'])
export const FILE_LIMIT = 5000
/** How many matches of each kind the palette lists. */
export const RESULT_LIMIT = 20

/**
 * The project's files, nearest the top first (so the limit cuts off the deepest ones).
 * `cancelled` is asked between folders, to give up when the palette has been closed.
 */
export async function listFiles(root: string, fs: Pick<FileSystem, 'readDir'>, cancelled: () => boolean = () => false, limit = FILE_LIMIT): Promise<string[]> {
  const files: string[] = []
  const folders = [root]
  // `folders` grows while it is being walked: a breadth-first walk.
  for (let i = 0; i < folders.length && files.length < limit && !cancelled(); i++) {
    const entries = await fs.readDir(folders[i]).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDir) {
        if (files.length < limit) files.push(entry.path)
      } else if (!SKIP_DIRS.has(entry.name)) folders.push(entry.path)
    }
  }
  return files
}

const wordsOf = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean)

/** Do all the words typed appear in `text`? False for an empty query. */
export function matchesQuery(text: string, query: string) {
  const words = wordsOf(query)
  const lower = text.toLowerCase()
  return words.length > 0 && words.every((w) => lower.includes(w))
}

/** Files whose path in the project matches, those matching by name first, shortest first. */
export function matchFiles(files: string[], root: string, query: string, limit = RESULT_LIMIT) {
  return files
    .map((path) => ({ path, name: baseName(path), relative: relativeTo(root, path) }))
    .filter((f) => matchesQuery(f.relative, query))
    .map((f) => ({ ...f, byName: matchesQuery(f.name, query) }))
    .sort((a, b) => Number(b.byName) - Number(a.byName) || a.name.length - b.name.length || a.relative.localeCompare(b.relative))
    .slice(0, limit)
}
