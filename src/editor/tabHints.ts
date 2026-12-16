// The folder shown after a tab's name when another open tab has the same name
// (two Order.cs files), so you can tell them apart. Pure: no page, no store.

/** The parts of a path, whichever slash it uses. */
const parts = (path: string) => path.split(/[\\/]+/).filter(Boolean)

/**
 * For each tab whose name is shared with another open tab, the shortest end of its folder
 * path that tells them apart ("Models", or "Api/Models" if "Models" is shared too).
 * Tabs with a name of their own, and files not saved yet, get no hint.
 */
export function folderHints(tabs: readonly { path: string; name: string; untitled?: boolean }[]): Map<string, string> {
  const hints = new Map<string, string>()
  const byName = new Map<string, { path: string; folders: string[] }[]>()
  for (const t of tabs) {
    if (t.untitled) continue
    const folders = parts(t.path).slice(0, -1)
    const group = byName.get(t.name) ?? []
    group.push({ path: t.path, folders })
    byName.set(t.name, group)
  }
  for (const group of byName.values()) {
    if (group.length < 2) continue
    const longest = Math.max(...group.map((g) => g.folders.length))
    // Show one more folder at a time, until every tab of this name has a different ending.
    for (let depth = 1; depth <= Math.max(longest, 1); depth++) {
      const ends = group.map((g) => g.folders.slice(-depth).join('/'))
      if (new Set(ends).size === group.length || depth === Math.max(longest, 1)) {
        group.forEach((g, i) => ends[i] && hints.set(g.path, ends[i]!))
        break
      }
    }
  }
  return hints
}
