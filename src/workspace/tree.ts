// Pure helpers for the file tree.

import { relativeTo, type DirEntry } from './fs'

/** Folders that are noise in a code project. Hidden from the tree (still on disk, of course). */
export const IGNORED = new Set(['.git', 'node_modules', 'target', '.DS_Store', 'Thumbs.db', '__pycache__', '.venv', '.idea'])

/**
 * Folders whose contents the open folder's watcher leaves out: dependencies, caches and build
 * output that tools write and rewrite by the thousand. Deleting a big one with watching on could
 * hold up Linux for minutes. Names people also give to their own folders (build, dist, out, bin,
 * vendor) are still watched.
 */
export const UNWATCHED = [
  '.git/objects', '.claude/worktrees',
  'node_modules', 'bower_components', '.pnpm-store', '.yarn/cache',
  '.next', '.nuxt', '.svelte-kit', '.turbo', '.parcel-cache', '.angular', '.cache',
  '__pycache__', '.venv', 'venv', '.tox', '.mypy_cache', '.pytest_cache', '.ruff_cache',
  'target', '.gradle', '.vs',
  '.godot', '.import',
  '.build', 'DerivedData', 'Pods', '.dart_tool',
  '.zig-cache', 'zig-cache', '_build', '.stack-work', 'dist-newstyle', '.terraform',
]

/** Is `path` in a folder of `root` that isn't watched, so what's on disk may be newer than what was last read? */
export function isUnwatched(root: string | null, path: string) {
  const inside = relativeTo(root, path)
  if (inside === path) return false
  const folders = `/${inside.slice(0, inside.lastIndexOf('/') + 1)}`
  return UNWATCHED.some((name) => folders.includes(`/${name}/`))
}

/** Folders first, then files, each sorted case-insensitively with numbers in order. */
export function sortEntries(entries: DirEntry[], hidden: ReadonlySet<string> = IGNORED): DirEntry[] {
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  return entries
    .filter((e) => !hidden.has(e.name))
    .sort((a, b) => (a.isDir === b.isDir ? collator.compare(a.name, b.name) : a.isDir ? -1 : 1))
}

/** Rows to render for a tree: depth-first through expanded folders. */
export interface TreeRow {
  entry: DirEntry
  depth: number
  expanded: boolean
}

export function flattenTree(
  root: string,
  children: ReadonlyMap<string, DirEntry[]>,
  expanded: ReadonlySet<string>,
): TreeRow[] {
  const rows: TreeRow[] = []
  const walk = (dir: string, depth: number) => {
    for (const entry of children.get(dir) ?? []) {
      const isOpen = entry.isDir && expanded.has(entry.path)
      rows.push({ entry, depth, expanded: isOpen })
      if (isOpen) walk(entry.path, depth + 1)
    }
  }
  walk(root, 0)
  return rows
}
