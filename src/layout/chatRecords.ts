// What one chat keeps about the panels: the floats over it, and its own layout if it has
// one. Saved chats are kept in layouts.json by their session id. A chat that hasn't
// started has none yet, so its record waits in memory until it does (as a chat's theme
// does, app/scopedThemes.ts).

import { readFloats, type Float } from './floats'
import type { PanelId } from './tree'

/** The chat on screen, or any other: Tinkr's id for it, and its saved id once it has one. */
export interface ChatRef {
  key: string
  sessionId: string | null
}

/** A chat's own arrangement: the preset it started from, and how it was last left (saved.ts). */
export interface ChatLayout {
  preset: string
  state: unknown
}

export interface ChatRecord {
  floats?: Float[]
  layout?: ChatLayout
  /** When it last changed, to drop the oldest if there get to be very many. */
  used?: number
}

export interface RecordStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

const KEY = 'tinkr.layout.chats'
/** Chats deleted outside Tinkr leave their records behind, so there is a limit. */
export const MAX_RECORDS = 300

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

function readRecord(json: unknown): ChatRecord | null {
  if (!isObject(json)) return null
  const floats = readFloats(json.floats)
  const layout = isObject(json.layout) && typeof json.layout.preset === 'string' ? { preset: json.layout.preset, state: json.layout.state ?? null } : undefined
  if (!floats.length && !layout) return null
  return { ...(floats.length ? { floats } : {}), ...(layout ? { layout } : {}), used: typeof json.used === 'number' ? json.used : 0 }
}

/** The panels a saved arrangement holds. */
export function panelsInSaved(state: unknown, found: Set<PanelId> = new Set()): Set<PanelId> {
  if (Array.isArray(state)) for (const item of state) panelsInSaved(item, found)
  else if (isObject(state)) {
    if (Array.isArray(state.tabs)) for (const tab of state.tabs) if (typeof tab === 'string') found.add(tab)
    for (const value of [state.root, state.children]) if (value) panelsInSaved(value, found)
  }
  return found
}

export class ChatRecords {
  private saved = new Map<string, ChatRecord>()
  private drafts = new Map<string, ChatRecord>()

  constructor(private store: RecordStore) {
    try {
      const json: unknown = JSON.parse(store.getItem(KEY) ?? '{}')
      if (isObject(json)) {
        for (const [id, value] of Object.entries(json)) {
          const record = readRecord(value)
          if (record) this.saved.set(id, record)
        }
      }
    } catch {
      /* unreadable: start with none */
    }
  }

  get(ref: ChatRef): ChatRecord | undefined {
    return ref.sessionId ? this.saved.get(ref.sessionId) : this.drafts.get(ref.key)
  }

  /** Change a chat's record. One left with nothing in it is forgotten. */
  update(ref: ChatRef, change: (record: ChatRecord) => void) {
    const record: ChatRecord = { ...this.get(ref) }
    change(record)
    if (!record.floats?.length) delete record.floats
    if (!record.layout) delete record.layout
    const [map, id] = ref.sessionId ? [this.saved, ref.sessionId] : [this.drafts, ref.key]
    if (record.floats || record.layout) map.set(id, { ...record, used: Date.now() })
    else map.delete(id)
    if (ref.sessionId) this.persist()
  }

  /** The chat is about to start a new session (a hand off): its record waits under its key. */
  restarting(sessionId: string, key: string) {
    const record = this.saved.get(sessionId)
    if (record) this.drafts.set(key, record)
  }

  /** The chat has started: save what it had under its session id. */
  started(key: string, sessionId: string) {
    const record = this.drafts.get(key)
    if (!record) return
    this.drafts.delete(key)
    this.saved.set(sessionId, record)
    this.persist()
  }

  /** A forked chat looks like the one it came from. */
  copy(from: ChatRef, to: ChatRef) {
    const record = this.get(from)
    if (!record) return
    const { floats, layout } = JSON.parse(JSON.stringify(record)) as ChatRecord
    this.update(to, (r) => Object.assign(r, { floats, layout }))
  }

  /** The chat was deleted. */
  forget(sessionId: string) {
    if (this.saved.delete(sessionId)) this.persist()
  }

  all(): ChatRecord[] {
    return [...this.saved.values(), ...this.drafts.values()]
  }

  /** Every record with the chat it belongs to (a saved chat by its session id, one that hasn't started by its key). */
  entries(): { ref: ChatRef; record: ChatRecord }[] {
    return [
      ...[...this.saved].map(([sessionId, record]) => ({ ref: { key: '', sessionId }, record })),
      ...[...this.drafts].map(([key, record]) => ({ ref: { key, sessionId: null }, record })),
    ]
  }

  private persist() {
    if (this.saved.size > MAX_RECORDS) {
      const oldest = [...this.saved].sort((a, b) => (a[1].used ?? 0) - (b[1].used ?? 0))
      for (const [id] of oldest.slice(0, this.saved.size - MAX_RECORDS)) this.saved.delete(id)
    }
    try {
      if (this.saved.size) this.store.setItem(KEY, JSON.stringify(Object.fromEntries(this.saved)))
      else this.store.removeItem(KEY)
    } catch {
      /* not persisted */
    }
  }
}
