// Review of Claude's file edits.
//
// Before each edit the sidecar sends the file's text. The first one we see for a file
// becomes its *baseline*: what the file looked like before Claude touched it. The file
// is "changed" while its text on disk differs from the baseline. Accepting moves the
// baseline forward (all at once, or chunk by chunk in the editor); rejecting writes the
// baseline back to disk. Baselines carry across turns until everything is reviewed.

import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { Text } from '@codemirror/state'
import { Chunk } from '@codemirror/merge'
import type { FileEvent } from './chat'
import { usePlugins } from './plugins'
import { useWorkspace } from './workspace'
import { chatProjects } from '../app/chatProjects'
import { detectEndings, normalizeEol, restoreEndings } from '../editor/lineEndings'
import { baseName, relativeTo, samePath } from '../workspace/fs'

export interface ReviewFile {
  /** Absolute path. */
  path: string
  /** For display: relative to the project, or "plugins/..." in Tinkr's plugins folder. */
  relPath: string
  /** The text before Claude's edits, with LF line breaks; null if Claude created the file. */
  baseline: string | null
  /** The same text as the file had it (CRLF and all): what Reject writes back. */
  baselineRaw: string | null
  /** The text on disk now, with LF line breaks; null if the file is gone. */
  current: string | null
  added: number
  removed: number
}

const toText = (s: string | null) => Text.of((s ?? '').split('\n'))

/** Lines added and removed between two versions, counted per changed chunk. */
export function lineStats(before: string | null, after: string | null) {
  const a = toText(before)
  const b = toText(after)
  let added = 0
  let removed = 0
  for (const c of Chunk.build(a, b)) {
    // A chunk covers whole lines; `endA`/`endB` is the end of its last line.
    if (c.toA > c.fromA) removed += a.lineAt(c.endA).number - a.lineAt(c.fromA).number + 1
    if (c.toB > c.fromB) added += b.lineAt(c.endB).number - b.lineAt(c.fromB).number + 1
  }
  // A created file starts empty: don't count its one empty "line" as removed.
  if (before === null) removed = 0
  return { added, removed }
}

/**
 * The lines of `after` that differ from `before`, as 1-based inclusive ranges. A chunk that
 * only removed lines is the one line where they were (or the last line, at the end).
 */
export function changedLines(before: string | null, after: string | null): { startLine: number; endLine: number }[] {
  const a = toText(before)
  const b = toText(after)
  return Chunk.build(a, b).map((c) => {
    const first = b.lineAt(Math.min(c.fromB, b.length)).number
    const last = c.toB > c.fromB ? b.lineAt(c.endB).number : first
    return { startLine: first, endLine: Math.max(first, last) }
  })
}

export const useReview = defineStore('review', () => {
  const files = ref<ReviewFile[]>([])
  /** Baselines announced by `fileWillChange` whose edit hasn't finished yet. */
  const pending = new Map<string, string | null>()
  /** Listeners told when Claude changed a file (App opens it in the editor). */
  const changeListeners = new Set<(path: string) => void>()

  const count = computed(() => files.value.length)
  const totals = computed(() =>
    files.value.reduce((t, f) => ({ added: t.added + f.added, removed: t.removed + f.removed }), { added: 0, removed: 0 }),
  )

  const fs = () => useWorkspace().fs
  const find = (path: string) => files.value.find((f) => samePath(f.path, path))
  const pendingKey = (path: string) => [...pending.keys()].find((k) => samePath(k, path))

  /** The file's text with LF line breaks, so CRLF against LF is never a change. */
  async function readDisk(path: string): Promise<string | null> {
    try {
      return normalizeEol(await fs().readText(path))
    } catch {
      return null // deleted (or unreadable)
    }
  }

  /** A short name for a file: where it is in the project or the plugins folder. */
  function displayPath(path: string) {
    const inProject = relativeTo(useWorkspace().root, path)
    if (inProject !== path) return inProject
    const inPlugins = relativeTo(usePlugins().dir, path)
    if (inPlugins !== path) return `plugins/${inPlugins}`
    for (const { home } of chatProjects.all()) {
      if (home && relativeTo(home, path) !== path) return `${baseName(home)}/${relativeTo(home, path)}`
    }
    return path
  }

  /** Add, update or drop a file's entry for its current text. */
  function update(path: string, baseline: string | null, current: string | null, baselineRaw: string | null = baseline) {
    const existing = find(path)
    if (current === baseline) {
      if (existing) files.value.splice(files.value.indexOf(existing), 1)
      return false
    }
    const stats = lineStats(baseline, current)
    if (existing) Object.assign(existing, { baseline, baselineRaw, current, ...stats })
    else files.value.push({ path, relPath: displayPath(path), baseline, baselineRaw, current, ...stats })
    return true
  }

  /** Events from the agent (wired up via `chat.onFileEvent`). */
  async function onAgentFile(e: FileEvent) {
    if (e.type === 'fileWillChange') {
      // Keep the oldest baseline: the one from before Claude's first edit.
      if (!find(e.path) && pendingKey(e.path) === undefined) pending.set(e.path, e.before)
      return
    }
    const key = pendingKey(e.path)
    const tracked = find(e.path)
    if (!tracked && key === undefined) return
    const raw = tracked ? tracked.baselineRaw : pending.get(key!)!
    if (key !== undefined) pending.delete(key)
    if (update(tracked?.path ?? e.path, raw === null ? null : normalizeEol(raw), await readDisk(e.path), raw)) {
      for (const l of changeListeners) l(tracked?.path ?? e.path)
    }
  }

  /** A file's text changed outside Claude's tools (the user saved, or another program wrote it). */
  function noteText(path: string, text: string) {
    const f = find(path)
    if (f) update(f.path, f.baseline, text, f.baselineRaw)
  }

  /** Files changed on disk (workspace watcher): refresh the ones under review. */
  async function onDiskChange(paths: string[]) {
    for (const f of [...files.value]) {
      if (paths.some((p) => samePath(p, f.path))) update(f.path, f.baseline, await readDisk(f.path), f.baselineRaw)
    }
  }

  /** Accepted part of a file's changes in the editor: `baseline` is the new reference text. */
  function setBaseline(path: string, baseline: string) {
    const f = find(path)
    if (!f) return
    // The accepted text comes from the editor (all LF): give it the endings the file had.
    const raw = f.baselineRaw === null ? baseline : restoreEndings(baseline, f.baselineRaw, detectEndings(f.baselineRaw).eol)
    update(f.path, baseline, f.current, raw)
  }

  /** Keep all of Claude's changes to a file. */
  function accept(path: string) {
    const f = find(path)
    if (f) files.value.splice(files.value.indexOf(f), 1)
  }

  /** Undo all of Claude's changes to a file: write the baseline back (or delete a created file). */
  async function reject(path: string) {
    const f = find(path)
    if (!f) return
    if (f.baseline === null) await fs().remove(f.path)
    else await fs().writeText(f.path, f.baselineRaw ?? f.baseline)
    files.value.splice(files.value.indexOf(f), 1)
  }

  function acceptAll() {
    files.value = []
  }

  async function rejectAll() {
    for (const f of [...files.value]) await reject(f.path)
  }

  /** Forget everything (switching folders). */
  function clear() {
    files.value = []
    pending.clear()
  }

  function onChanged(listener: (path: string) => void) {
    changeListeners.add(listener)
    return () => changeListeners.delete(listener)
  }

  return { files, count, totals, find, onAgentFile, noteText, onDiskChange, setBaseline, accept, reject, acceptAll, rejectAll, clear, onChanged }
})
