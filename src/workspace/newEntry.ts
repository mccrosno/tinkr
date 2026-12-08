// Naming a new file or folder in the Files tree. Pure.

import { IGNORED } from './tree'

/**
 * Why `name` can't be made beside `siblings`, or null if it can. A name is one step:
 * nothing that would land outside the folder it was typed in.
 */
export function nameProblem(name: string, siblings: readonly string[], windows: boolean, hidden: ReadonlySet<string> = IGNORED): string | null {
  if (!name.trim()) return 'Type a name.'
  if (name === '.' || name === '..') return `"${name}" isn't a name.`
  if (/[\\/]/.test(name)) return "A name can't have slashes: make the folder first."
  if (name.includes('\0')) return "That name can't be used."
  if (windows) {
    if (/[<>:"|?*\x00-\x1f]/.test(name)) return 'A name can\'t have < > : " | ? or *.'
    if (/[. ]$/.test(name)) return "A name can't end with a dot or a space."
    if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) return 'Windows keeps that name for itself.'
  }
  if (hidden.has(name)) return `"${name}" is hidden from the tree; make it in a terminal.`
  // Ignoring case: on Windows and macOS these are the same file.
  if (siblings.some((s) => s.toLowerCase() === name.toLowerCase())) return `"${name}" already exists.`
  return null
}

/** Where a new entry goes: the selected folder, the selected file's folder, else the root. */
export function targetFolder(root: string, selected: { path: string; isDir: boolean } | null, parentOf: (path: string) => string) {
  if (!selected) return root
  return selected.isDir ? selected.path : parentOf(selected.path)
}
