// Keeps what Claude showed in a chat (`screenshot` and `show` cards), because Claude Code's
// own stored transcript only has the tool calls, not the pictures. One JSON file per chat in
// Tinkr's config folder (`~/.config/tinkr/artifacts/<chat id>.json`), each card tied to the
// tool call that made it, so a reopened chat can put it back in the same place.
// Failing to read or write is never an error for the chat: the card just isn't kept.

import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Artifact } from '../../shared/protocol'

export interface StoredArtifact {
  /** The tool call (`toolUseId`) that showed it; null if that wasn't known (it goes at the end). */
  after: string | null
  artifact: Artifact
}

/**
 * `~/.config/tinkr/artifacts`: the same path on every OS, like the plugins folder (SPEC.md).
 * `TINKR_CONFIG_DIR` moves the config folder for a second development copy (plugins.rs).
 */
export const defaultArtifactsDir = () => join(process.env.TINKR_CONFIG_DIR || join(homedir(), '.config', 'tinkr'), 'artifacts')

/** Chat ids are UUIDs; anything else isn't used as a file name. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,100}$/
const fileOf = (dir: string, sessionId: string) => (SAFE_ID.test(sessionId) ? join(dir, `${sessionId}.json`) : null)

/** Saves for one chat happen one after another, so two cards shown close together don't overwrite each other. */
const queues = new Map<string, Promise<unknown>>()
function inOrder<T>(key: string, work: () => Promise<T>): Promise<T> {
  const next = (queues.get(key) ?? Promise.resolve()).catch(() => {}).then(work)
  queues.set(key, next)
  void next.finally(() => queues.get(key) === next && queues.delete(key)).catch(() => {})
  return next
}

function isStored(x: unknown): x is StoredArtifact {
  const a = (x as StoredArtifact | null)?.artifact as Partial<Artifact> | undefined
  return !!a && typeof a === 'object' && typeof a.id === 'string' && (a.kind === 'image' || a.kind === 'audio' || a.kind === 'video' || a.kind === 'html' || a.kind === 'memory')
}

/** The cards kept for a chat, in the order they were shown. A missing or damaged file is no cards. */
export async function readArtifacts(dir: string, sessionId: string): Promise<StoredArtifact[]> {
  const file = fileOf(dir, sessionId)
  if (!file) return []
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
    return Array.isArray(parsed) ? parsed.filter(isStored) : []
  } catch {
    return []
  }
}

/** Add a card to a chat's file. */
export function saveArtifact(dir: string, sessionId: string, entry: StoredArtifact): Promise<void> {
  const file = fileOf(dir, sessionId)
  if (!file) return Promise.resolve()
  return inOrder(file, async () => {
    const all = await readArtifacts(dir, sessionId)
    all.push(entry)
    await mkdir(dir, { recursive: true })
    // Written to a side file and renamed, so a crash mid-write can't leave half a file.
    const temp = `${file}.tmp`
    await writeFile(temp, JSON.stringify(all))
    await rename(temp, file)
  })
}

/** A chat that continued under a new id (resuming can give one): its cards come along. */
export function carryArtifacts(dir: string, from: string, to: string): Promise<void> {
  const source = fileOf(dir, from)
  const target = fileOf(dir, to)
  if (!source || !target || source === target) return Promise.resolve()
  return inOrder(target, async () => {
    const existing = await readArtifacts(dir, to)
    const old = await readArtifacts(dir, from)
    if (!old.length) return
    await mkdir(dir, { recursive: true })
    // The old cards come first: they were shown first.
    await writeFile(target, JSON.stringify([...old, ...existing.filter((e) => !old.some((o) => o.artifact.id === e.artifact.id))]))
  })
}

const keptWithout = (all: StoredArtifact[], tools: Set<string>) => all.filter((e) => e.after === null || !tools.has(e.after))

/** Give a forked chat the cards of the part it shares: all but those of `leftOut` tool calls. */
export function copyArtifacts(dir: string, from: string, to: string, leftOut: Set<string>): Promise<void> {
  const target = fileOf(dir, to)
  if (!target) return Promise.resolve()
  return inOrder(target, async () => {
    const kept = keptWithout(await readArtifacts(dir, from), leftOut)
    if (!kept.length) return
    await mkdir(dir, { recursive: true })
    await writeFile(target, JSON.stringify(kept))
  })
}

/** Forget the cards of `tools`' calls (the chat was rewound past them). */
export function dropArtifacts(dir: string, sessionId: string, tools: Set<string>): Promise<void> {
  const file = fileOf(dir, sessionId)
  if (!file) return Promise.resolve()
  return inOrder(file, async () => {
    const all = await readArtifacts(dir, sessionId)
    const kept = keptWithout(all, tools)
    if (kept.length !== all.length) await writeFile(file, JSON.stringify(kept))
  })
}

/** Forget a chat's cards (the chat was deleted). */
export async function removeArtifacts(dir: string, sessionId: string): Promise<void> {
  const file = fileOf(dir, sessionId)
  if (file) await rm(file, { force: true }).catch(() => {})
}

