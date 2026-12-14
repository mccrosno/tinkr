// Shared memory: one Markdown file per memory, with a few lines of frontmatter. Both the
// sidecar (the agents' tools) and the app (Settings, Memory) read and write these, so the
// format is defined here, without anything from Node or the page.
//
// In Tinkr's config folder:
//   memory/global/<id>.md
//   memory/projects/<key>/project.json      {"path": "...", "name": "..."}
//   memory/projects/<key>/<id>.md
//   memory/chat-projects/<project id>/<id>.md   a chat project's (shared/chatProject.ts)
// A project's folder is found by the `path` in its project.json; <key> only names new ones.
// "project" is the open folder; "chat-project" is a group of chats the user made.

export type MemoryScope = 'global' | 'project' | 'chat-project'

export interface MemoryMeta {
  title: string
  description: string
  /** Which agent wrote it last. */
  agent: string
  /** ISO dates. */
  created: string
  updated: string
  /** The chat it was written in, or ''. */
  chat: string
  /** That chat had read content from outside the project (web, plugins, other chats). */
  outside: boolean
}

export interface Memory extends MemoryMeta {
  /** The file's name without ".md". */
  id: string
  body: string
}

export interface ProjectInfo {
  path: string
  name: string
}

/**
 * `body`: characters in one note (20000 since 3.2.0, up from 4000: a topic no longer has to be split
 * over several notes). `merge`: notes one save may fold into another. `index` is the list of titles
 * an agent is told at the start of a chat, which doesn't grow with the notes.
 */
export const MEMORY_LIMITS = { title: 80, description: 160, body: 20000, perScope: 200, index: 4000, merge: 10 }

export const isMemoryId = (id: string) => /^[a-z0-9][a-z0-9-]{0,59}$/.test(id)

/**
 * The [[links]] in a note's text, as written inside the brackets (an id or a title), without
 * repeats. A link is only a pointer: the memory tools resolve it to an id for the reader.
 */
export function linksIn(body: string): string[] {
  const found = new Set<string>()
  for (const m of body.matchAll(/\[\[([^\[\]\n]{1,80})\]\]/g)) found.add(m[1]!.trim())
  found.delete('')
  return [...found].slice(0, 20)
}

/** The readable part of a memory's file name: plain ASCII, safe on every system once a suffix is added. */
export function slugOf(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 48)
    .replace(/^-+|-+$/g, '')
  return slug || 'memory'
}

const FIELDS = ['title', 'description', 'agent', 'created', 'updated', 'chat', 'outside'] as const

export function formatMemory(m: MemoryMeta & { body: string }): string {
  // Each value is written as JSON, which is also valid YAML, so nothing needs a YAML library.
  const head = FIELDS.map((f) => `${f}: ${JSON.stringify(m[f])}`).join('\n')
  return `---\n${head}\n---\n${m.body.trim()}\n`
}

/** A memory file's contents, or null if it isn't one. Hand edits are forgiven where they can be. */
export function parseMemory(id: string, text: string): Memory | null {
  const match = /^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(text)
  if (!match) return null
  const values = new Map<string, unknown>()
  for (const line of match[1]!.split(/\r?\n/)) {
    const field = /^([a-z]+):[ \t]*(.*)$/.exec(line)
    if (!field) continue
    const raw = field[2]!.trim()
    try {
      values.set(field[1]!, JSON.parse(raw))
    } catch {
      values.set(field[1]!, raw)
    }
  }
  const str = (name: string) => (typeof values.get(name) === 'string' ? (values.get(name) as string) : '')
  const body = match[2]!.replace(/\r\n/g, '\n').trim()
  return {
    id,
    title: str('title') || id,
    description: str('description'),
    agent: str('agent'),
    created: str('created'),
    updated: str('updated'),
    chat: str('chat'),
    // Anything but a clear "false" counts as outside.
    outside: values.get('outside') !== false && values.get('outside') !== 'false',
    body,
  }
}
