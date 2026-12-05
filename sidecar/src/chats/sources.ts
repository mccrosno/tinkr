// The past chats from Claude Code's transcripts (Tinkr's, the CLI's and Desktop's) and
// Tinkr's copies of other agents' chats, and which project each belongs to.
//
// A chat id is never made into a path: it is only looked up in what was listed.

import { listSessions } from '@anthropic-ai/claude-agent-sdk'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { AGENT_IDS, type AgentId } from '../../../shared/agents'
import type { StoredChat } from '../acp/chatStore'
import { agentsDir } from '../acp/chatStore'
import { chatTitle, sameFolder } from '../history'
import { cleanTitle, fromItems, fromTranscript, type ChatMessage } from './extract'

export interface PastChat {
  id: string
  agent: AgentId
  title: string
  /** Null = a chat without a folder (ACP); undefined = the transcript doesn't say. */
  folder: string | null | undefined
  date: number
  /** The file it is in, as found by listing. */
  path: string
}

export interface Loaded {
  messages: ChatMessage[]
  /** How much was read from disk: 0 if it came from the cache. */
  bytes: number
}

/** A small least-recently-used cache of extracted text, bounded by its total length. */
const MAX_CACHED = 20_000_000
const cache = new Map<string, { messages: ChatMessage[]; size: number }>()
let cached = 0

function remember(key: string, messages: ChatMessage[]) {
  const size = messages.reduce((n, m) => n + m.text.length, 100)
  if (size > MAX_CACHED || cache.has(key)) return
  cache.set(key, { messages, size })
  cached += size
  for (const [old, entry] of cache) {
    if (cached <= MAX_CACHED) break
    cache.delete(old)
    cached -= entry.size
  }
}

function recall(key: string) {
  const entry = cache.get(key)
  if (!entry) return undefined
  cache.delete(key) // moved to the end: used most recently
  cache.set(key, entry)
  return entry.messages
}

const keyOf = (path: string, s: { mtimeMs: number; size: number }) => `${path}\0${s.mtimeMs}\0${s.size}`

/** A chat's messages; null if its file has gone or can't be read. */
export async function loadMessages(chat: PastChat): Promise<Loaded | null> {
  try {
    const info = await stat(chat.path)
    const key = keyOf(chat.path, info)
    const known = recall(key)
    if (known) return { messages: known, bytes: 0 }
    const text = await readFile(chat.path, 'utf8')
    const messages = chat.agent === 'claude' ? fromTranscript(text) : fromItems((JSON.parse(text) as StoredChat).items)
    remember(key, messages)
    return { messages, bytes: info.size }
  } catch {
    return null
  }
}

/** Session id -> transcript file. */
async function transcripts() {
  const projects = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects')
  const found = new Map<string, string[]>()
  for (const folder of await readdir(projects).catch(() => [])) {
    for (const name of await readdir(join(projects, folder)).catch(() => [])) {
      if (!name.endsWith('.jsonl')) continue
      const id = name.slice(0, -'.jsonl'.length)
      found.set(id, [...(found.get(id) ?? []), join(projects, folder, name)])
    }
  }
  return found
}

/** The same session can be in two folders (a copied project): the newest file counts. */
async function newest(paths: string[]) {
  if (paths.length === 1) return paths[0]
  const times = await Promise.all(paths.map(async (path) => ({ path, at: (await stat(path).catch(() => null))?.mtimeMs ?? 0 })))
  return times.sort((a, b) => b.at - a.at)[0]?.path
}

async function claudeChats(): Promise<PastChat[]> {
  const [sessions, files] = await Promise.all([listSessions({}), transcripts()])
  const chats = await Promise.all(
    sessions
      .filter((s) => !s.archived)
      .map(async (s): Promise<PastChat | null> => {
        const paths = files.get(s.sessionId)
        const path = paths && (await newest(paths))
        if (!path) return null
        const title = chatTitle({ customTitle: s.customTitle, firstPrompt: s.firstPrompt === undefined ? undefined : cleanTitle(s.firstPrompt), summary: cleanTitle(s.summary ?? '') })
        return { id: s.sessionId, agent: 'claude', title, folder: s.cwd || undefined, date: s.lastModified, path }
      }),
  )
  return chats.filter((c): c is PastChat => c !== null)
}

/** What is listed about each stored ACP chat, so unchanged files aren't parsed again. */
const acpListed = new Map<string, { key: string; chat: PastChat | null }>()

async function acpChat(path: string): Promise<PastChat | null> {
  try {
    const key = keyOf(path, await stat(path))
    const known = acpListed.get(path)
    if (known?.key === key) return known.chat
    const c = JSON.parse(await readFile(path, 'utf8')) as StoredChat
    const ok = AGENT_IDS.includes(c?.agent) && typeof c.sessionId === 'string' && typeof c.title === 'string' && Array.isArray(c.items)
    const chat: PastChat | null = ok
      ? { id: c.sessionId, agent: c.agent, title: cleanTitle(c.title) || 'Untitled chat', folder: typeof c.folder === 'string' ? c.folder : null, date: Number(c.lastModified) || 0, path }
      : null
    if (chat) remember(key, fromItems(c.items))
    acpListed.set(path, { key, chat })
    return chat
  } catch {
    return null // missing or damaged
  }
}

async function acpChats(): Promise<PastChat[]> {
  const dir = join(agentsDir(), 'chats') // where ChatStore writes
  const names = (await readdir(dir).catch(() => [])).filter((n) => n.endsWith('.json'))
  const chats: (PastChat | null)[] = []
  // One at a time: these can hold pictures, and all at once would be a lot of memory.
  for (const name of names) chats.push(await acpChat(join(dir, name)))
  return chats.filter((c): c is PastChat => c !== null)
}

/** Every past chat, newest first. */
export async function allChats(): Promise<PastChat[]> {
  const [claude, others] = await Promise.all([claudeChats(), acpChats()])
  return [...claude, ...others].sort(newestFirst)
}

export const newestFirst = (a: { date: number; id: string }, b: { date: number; id: string }) => b.date - a.date || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Whether a chat without a folder: Claude's run in the home folder, ACP's say null. */
const folderless = (chat: PastChat, windows?: boolean) =>
  chat.agent === 'claude' ? typeof chat.folder === 'string' && sameFolder(chat.folder, homedir(), windows) : chat.folder === null

export const folderLabel = (chat: PastChat) => (folderless(chat) ? 'no folder' : (chat.folder ?? 'unknown folder'))

/**
 * A test of whether a chat belongs to `project` (left out: the chats without a folder).
 * A transcript that names no folder belongs to none, so it counts as another project.
 */
export async function projectTest(project: string | undefined, windows?: boolean): Promise<(chat: PastChat) => boolean> {
  if (!project) return (chat) => folderless(chat, windows)
  // Claude Code records the real path, which differs for a project opened through a link.
  const real = await realpath(project).catch(() => project)
  return (chat) => typeof chat.folder === 'string' && (sameFolder(chat.folder, project, windows) || sameFolder(chat.folder, real, windows))
}

/** Whether a past chat belongs to this project ("current"), another ("other"), or doesn't exist (null). */
export async function chatProject(chatId: string, project: string | undefined): Promise<'current' | 'other' | null> {
  const chat = (await allChats()).find((c) => c.id === chatId)
  if (!chat) return null
  return (await projectTest(project))(chat) ? 'current' : 'other'
}
