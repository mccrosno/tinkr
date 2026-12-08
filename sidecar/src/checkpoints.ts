// Putting files back when a chat is rewound, with Claude Code's file checkpointing: chat
// turns run with `enableFileCheckpointing`, so Claude Code keeps a copy of each file before
// its edit tools (Write, Edit, MultiEdit, NotebookEdit) change it, per user message. Changes
// made by shell commands are not tracked, so they are never put back.
//
// Claude Code can't tell whether someone changed a file after Claude did, so Tinkr keeps its
// own record: after each edit by Claude, a hash of the file (`~/.config/tinkr/checkpoints/
// <chat id>.json`). A file that no longer matches has been changed by something else since.
// Before a real rewind, the files it replaces are copied to `~/.config/tinkr/rewound/`.

import { query, type RewindFilesResult } from '@anthropic-ai/claude-agent-sdk'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type { FileRewind, RewindFile } from '../../shared/protocol'
import { baseOptions, chatFolder } from './agent'
import { configDir } from './configDir'

export const ledgerDir = (config: string) => join(config, 'checkpoints')
export const backupsDir = (config: string) => join(config, 'rewound')

/** Copies of replaced files are kept this long. */
const KEEP_BACKUPS_MS = 30 * 24 * 60 * 60 * 1000

/** Chat ids are UUIDs; anything else isn't used as a file name. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,100}$/

/** A path as a key: absolute, and in one case on Windows (where case doesn't matter). */
export const pathKey = (path: string, windows = process.platform === 'win32') => {
  const p = resolve(path)
  return windows ? p.toLowerCase() : p
}

/** Path key -> sha256 of the file as Claude's last edit in the chat left it. */
export type Ledger = Record<string, string>

const ledgerFile = (config: string, sessionId: string) => (SAFE_ID.test(sessionId) ? join(ledgerDir(config), `${sessionId}.json`) : null)

/** The file's sha256, or null if there is no such file (or it can't be read). */
export async function hashFile(path: string): Promise<string | null> {
  try {
    return createHash('sha256').update(await readFile(path)).digest('hex')
  } catch {
    return null
  }
}

/** Writes to one chat's record happen one after another. */
const queues = new Map<string, Promise<unknown>>()
function inOrder<T>(key: string, work: () => Promise<T>): Promise<T> {
  const next = (queues.get(key) ?? Promise.resolve()).catch(() => {}).then(work)
  queues.set(key, next)
  void next.finally(() => queues.get(key) === next && queues.delete(key)).catch(() => {})
  return next
}

/** A chat's record; empty if there is none or it can't be read. */
export async function readLedger(config: string, sessionId: string): Promise<Ledger> {
  const file = ledgerFile(config, sessionId)
  if (!file) return {}
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
    if (!parsed || typeof parsed !== 'object') return {}
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'))
  } catch {
    return {}
  }
}

/** Set (a hash) or drop (null) entries of a chat's record. Never throws: the record is a safety net. */
export function updateLedger(config: string, sessionId: string, entries: Record<string, string | null>): Promise<void> {
  const file = ledgerFile(config, sessionId)
  if (!file) return Promise.resolve()
  return inOrder(file, async () => {
    const ledger = await readLedger(config, sessionId)
    for (const [path, hash] of Object.entries(entries)) {
      if (hash) ledger[pathKey(path)] = hash
      else delete ledger[pathKey(path)]
    }
    await mkdir(ledgerDir(config), { recursive: true })
    await writeFile(file, JSON.stringify(ledger))
  }).catch(() => {})
}

/** Claude's edit tool has just changed `path`: note what it looks like now. */
export async function noteEdit(config: string, sessionId: string, path: string): Promise<void> {
  const hash = await hashFile(path)
  if (hash) await updateLedger(config, sessionId, { [path]: hash })
}

/** A chat resumed under a new id keeps its record. */
export async function carryLedger(config: string, from: string, to: string): Promise<void> {
  if (from === to) return
  const old = await readLedger(config, from)
  if (Object.keys(old).length) await updateLedger(config, to, old)
}

/**
 * The files a rewind would put back, each with whether it is still as Claude left it.
 * `hashes` has each file's hash now (null = it's gone). (Pure; tested.)
 */
export function classify(paths: string[], ledger: Ledger, hashes: Map<string, string | null>, windows = process.platform === 'win32'): RewindFile[] {
  return paths.map((path) => {
    const recorded = ledger[pathKey(path, windows)]
    if (!recorded) return { path, state: 'unknown' as const }
    return { path, state: hashes.get(path) === recorded ? ('claude' as const) : ('changed' as const) }
  })
}

/** The same files in the same states: what the user saw is still true. (Pure; tested.) */
export function sameFiles(a: RewindFile[], b: RewindFile[], windows = process.platform === 'win32'): boolean {
  if (a.length !== b.length) return false
  const states = new Map(a.map((f) => [pathKey(f.path, windows), f.state]))
  return b.every((f) => states.get(pathKey(f.path, windows)) === f.state)
}

/** A short folder name for a backup: when, and which chat. */
export const backupName = (sessionId: string, now = new Date()) =>
  `${now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}-${sessionId.replace(/[^A-Za-z0-9]/g, '').slice(0, 8)}`

/** Copy the files that exist into a new backup folder, with a list of where each came from. */
async function backUp(config: string, sessionId: string, messageId: string, paths: string[]): Promise<string> {
  const root = backupsDir(config)
  await pruneBackups(root)
  const dir = join(root, backupName(sessionId))
  await mkdir(dir, { recursive: true })
  const files: { path: string; copy: string | null }[] = []
  for (const [i, path] of paths.entries()) {
    const exists = await stat(path).then((s) => s.isFile(), () => false)
    const copy = exists ? `${i + 1}-${basename(path)}` : null
    // A copy that fails stops the rewind: it was promised.
    if (copy) await copyFile(path, join(dir, copy))
    files.push({ path, copy })
  }
  await writeFile(join(dir, 'files.json'), JSON.stringify({ sessionId, messageId, at: new Date().toISOString(), files }, null, 2))
  return dir
}

/** Remove backup folders older than a month. */
async function pruneBackups(root: string) {
  const names = await readdir(root).catch(() => [] as string[])
  const now = Date.now()
  for (const name of names) {
    const dir = join(root, name)
    const s = await stat(dir).catch(() => null)
    if (s?.isDirectory() && now - s.mtimeMs > KEEP_BACKUPS_MS) await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/** What Claude Code says when a message has no checkpoint, in Tinkr's words. */
export function rewindError(error: string | undefined): string {
  if (!error) return "Claude Code couldn't put the files back."
  if (/no file checkpoint/i.test(error)) return 'There is no record of the files for this message: it was sent before Tinkr kept one, or while Claude was already working.'
  return error
}

/** A prompt stream that never yields: the CLI starts and resumes the chat, but nothing is sent. */
const idleInput = () =>
  (async function* () {
    await new Promise<never>(() => {})
  })()

export interface RewindRequest {
  sessionId: string
  messageId: string
  cwd?: string
  pluginsDir?: string
  dryRun: boolean
  /** For a real rewind: what the user was shown. */
  expect?: RewindFile[]
}

/** What Claude Code is asked; a seam for tests. */
export type RewindCall = (messageId: string, options: { dryRun: boolean }) => Promise<RewindFilesResult>

/**
 * Look at (dry run) or do a file rewind. A real one does a dry run first and goes ahead only
 * if it still matches `expect`, copies the files it will replace, and then notes the
 * restored files as Claude's in the record (Tinkr put them there).
 */
export async function rewindWith(call: RewindCall, req: RewindRequest): Promise<FileRewind> {
  const config = configDir(req.pluginsDir)
  const preview = await call(req.messageId, { dryRun: true })
  if (!preview.canRewind) return { canRewind: false, error: rewindError(preview.error), files: [] }
  const paths = preview.filesChanged ?? []
  const hashes = new Map(await Promise.all(paths.map(async (p) => [p, await hashFile(p)] as const)))
  const files = classify(paths, await readLedger(config, req.sessionId), hashes)
  const counts = { ...(preview.insertions !== undefined ? { insertions: preview.insertions } : {}), ...(preview.deletions !== undefined ? { deletions: preview.deletions } : {}) }
  if (req.dryRun) return { canRewind: true, files, ...counts }
  if (!req.expect || !sameFiles(req.expect, files)) {
    return { canRewind: false, error: 'The files changed since you looked. Look at them again before putting them back.', files, ...counts }
  }
  if (!files.length) return { canRewind: true, files, ...counts }
  const backupDir = await backUp(config, req.sessionId, req.messageId, paths)
  const done = await call(req.messageId, { dryRun: false })
  if (!done.canRewind) return { canRewind: false, error: rewindError(done.error), files, backupDir, ...counts }
  const now = await Promise.all(paths.map(async (p) => [p, await hashFile(p)] as const))
  await updateLedger(config, req.sessionId, Object.fromEntries(now))
  return { canRewind: true, files, backupDir, ...counts, ...(done.skippedLinks ? { skippedLinks: done.skippedLinks } : {}) }
}

/** `rewindWith` against the chat itself: a CLI that resumes it, sends nothing and saves nothing. */
export async function rewindFiles(cliPath: string, req: RewindRequest): Promise<FileRewind> {
  const abortController = new AbortController()
  const q = query({
    prompt: idleInput(),
    options: { ...baseOptions(cliPath, chatFolder(req.cwd)), resume: req.sessionId, enableFileCheckpointing: true, persistSession: false, abortController },
  })
  try {
    return await rewindWith((id, options) => q.rewindFiles(id, options), req)
  } finally {
    abortController.abort()
  }
}
