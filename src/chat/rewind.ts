// Rewinding a Claude chat with its files: what the card says and allows, worked out from the
// agent's dry run and what the app knows (unsaved editor text, files waiting for review,
// other chats working in the same folder). Pure, tested in test/rewind.test.ts; the store is
// `stores/rewind.ts`, the card `components/RewindCard.vue`.

import type { FileRewind, RewindFile } from '../agent/types'
import { relativeTo, samePath } from '../workspace/fs'

export interface RewindRow {
  path: string
  /** Relative to the chat's folder when it's inside it. */
  label: string
  /** Changed since Claude's last edit in this chat ("unknown": no record to tell). */
  changed: 'yes' | 'unknown' | null
  /** Open in the editor with unsaved changes. */
  unsaved: boolean
  /** Has changes waiting to be accepted or rejected. */
  inReview: boolean
}

export interface RewindPlan {
  /** Files can be put back for this message (there's a checkpoint and something to restore). */
  files: boolean
  /** Why files can't be put back for this message at all; the chat alone still can. */
  unavailable: string | null
  /** Why files can't be put back right now (the user can fix it and try again). */
  blocked: string | null
  rows: RewindRow[]
  /** How many files changed (or may have) since Claude's edit: their current text is replaced. */
  overwrites: number
}

export interface RewindContext {
  /** The chat's folder, for shorter names. */
  folder: string | null
  /** Paths of editor tabs with unsaved changes. */
  unsaved: string[]
  /** Paths waiting for review. */
  inReview: string[]
  /** Other chats working in the same folder now. */
  otherChatsWorking: number
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function rewindPlan(preview: FileRewind, ctx: RewindContext): RewindPlan {
  if (!preview.canRewind) return { files: false, unavailable: preview.error || "Files can't be put back for this message.", blocked: null, rows: [], overwrites: 0 }
  const has = (list: string[], path: string) => list.some((p) => samePath(p, path))
  const rows: RewindRow[] = preview.files.map((f: RewindFile) => ({
    path: f.path,
    label: relativeTo(ctx.folder, f.path),
    changed: f.state === 'changed' ? 'yes' : f.state === 'unknown' ? 'unknown' : null,
    unsaved: has(ctx.unsaved, f.path),
    inReview: has(ctx.inReview, f.path),
  }))
  if (!rows.length) return { files: false, unavailable: null, blocked: null, rows, overwrites: 0 }
  const unsaved = rows.filter((r) => r.unsaved)
  const blocked = unsaved.length
    ? `Save or discard the unsaved changes in ${unsaved.length === 1 ? unsaved[0].label : plural(unsaved.length, 'file')} first.`
    : ctx.otherChatsWorking
      ? `${ctx.otherChatsWorking === 1 ? 'Another chat is' : `${ctx.otherChatsWorking} other chats are`} working in this folder. Wait for ${ctx.otherChatsWorking === 1 ? 'it' : 'them'} to finish to put files back.`
      : null
  return { files: true, unavailable: null, blocked, rows, overwrites: rows.filter((r) => r.changed).length }
}

/** The line said after a file rewind. */
export function rewoundNote(result: FileRewind): string {
  const n = result.files.length
  const parts = [`Put back ${plural(n, 'file')} as ${n === 1 ? 'it was' : 'they were'} before that message.`]
  if (result.skippedLinks) parts.push(`${plural(result.skippedLinks, 'file')} behind a link ${result.skippedLinks === 1 ? 'was' : 'were'} left alone.`)
  if (result.backupDir) parts.push(`Copies of the replaced files are in \`${result.backupDir}\`.`)
  return parts.join(' ')
}
