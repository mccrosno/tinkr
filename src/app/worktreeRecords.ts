// The worktrees Tinkr made for chats, kept in settings.json under `git.worktrees`. Only a
// worktree recorded here can be removed from Tinkr, and a project's chat list also lists
// the chats of the worktrees made from it. Like `run.commands`, this stays out of
// `settingsCatalog.ts`, so agents can't change it with `change_setting`.

import { useSettings } from '../stores/settings'
import { relativeTo, samePath } from '../workspace/fs'

export interface WorktreeRecord {
  /** The worktree's folder. */
  path: string
  /** The folder it was made from (whose chat list shows its chats). */
  source: string
  /** The branch made for it. */
  branch: string
  /** What it started from: a branch name or a commit. */
  base: string
  created: number
}

const KEY = 'git.worktrees'
const MAX = 200

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown) => (typeof v === 'string' ? v : '')

/** What was saved, with anything unusable dropped. */
export function cleanRecords(value: unknown): WorktreeRecord[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((v) => {
    if (!isRecord(v)) return []
    const r = { path: text(v.path), source: text(v.source), branch: text(v.branch), base: text(v.base), created: typeof v.created === 'number' ? v.created : 0 }
    return r.path && r.source && r.branch ? [r] : []
  }).slice(0, MAX)
}

/** Is `path` the folder `folder` or inside it? */
export const isInside = (path: string, folder: string) => samePath(path, folder) || relativeTo(folder, path) !== path

export const worktreeRecords = {
  all: (): WorktreeRecord[] => cleanRecords(useSettings().appValue<unknown>(KEY, [])),
  add(record: WorktreeRecord) {
    const rest = this.all().filter((r) => !samePath(r.path, record.path))
    useSettings().setAppValue(KEY, [...rest, record].slice(-MAX))
  },
  remove(path: string) {
    const rest = this.all().filter((r) => !samePath(r.path, path))
    useSettings().setAppValue(KEY, rest.length ? rest : undefined)
  },
}

/** The record of the worktree whose folder is `folder` (null: no folder). */
export const recordFor = (folder: string | null) => (folder ? worktreeRecords.all().find((r) => samePath(r.path, folder)) : undefined)

/** The worktrees made from `source`. */
export const recordsFrom = (source: string) => worktreeRecords.all().filter((r) => samePath(r.source, source))
