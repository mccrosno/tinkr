// Saved chats of the ACP agents. Claude Code keeps Claude's chats itself; the others
// differ in what they will list and give back, so Tinkr keeps its own copy of the ones
// it ran: one JSON file each in `~/.config/tinkr/agents/chats/`. The agent still holds
// the memory of the chat, which is what continuing it uses.

import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { AGENT_IDS } from '../../../shared/agents'
import type { ChatSummary, HistoryItem } from '../../../shared/protocol'
import { chatTitle, sameFolder } from '../history'
import type { AcpAgentId } from './agents'

export interface StoredChat {
  sessionId: string
  agent: AcpAgentId
  /** Null = a chat without a folder. */
  folder: string | null
  title: string
  lastModified: number
  items: HistoryItem[]
  /** A hash of the instructions the agent has been given, so changed ones are sent again. */
  told?: string
  /** The agent has been given the shared memory index (once per chat). */
  memoryTold?: boolean
  /** The chat project (by id) the agent was last told about with its instructions; none if it wasn't in one. */
  chatProjectTold?: string
  /** The chat project (by id) whose memory index the agent has been given. */
  chatProjectMemoryTold?: string
  /**
   * The chat has read content from outside its folder, or may have (see
   * outsideContent.ts). Anything but a clear `false` counts as true.
   */
  outside?: boolean
}

/** Tinkr's folder for the other agents' things. */
export const agentsDir = (home = homedir()) => join(process.env.TINKR_CONFIG_DIR || join(home, '.config', 'tinkr'), 'agents')

export class ChatStore {
  /** Changes to one chat happen one after another, so none overwrites another. */
  private queues = new Map<string, Promise<unknown>>()

  constructor(private dir = join(agentsDir(), 'chats')) {}

  /** A session id is the agent's text, so it's never used as a file name itself. */
  private file(sessionId: string) {
    return join(this.dir, `${createHash('sha256').update(sessionId).digest('hex').slice(0, 40)}.json`)
  }

  private async readFile(path: string): Promise<StoredChat | null> {
    try {
      const c = JSON.parse(await readFile(path, 'utf8')) as StoredChat
      const known = AGENT_IDS.includes(c?.agent) && typeof c.sessionId === 'string' && typeof c.title === 'string' && Array.isArray(c.items)
      return known ? c : null
    } catch {
      return null // missing or damaged
    }
  }

  read(sessionId: string) {
    return this.readFile(this.file(sessionId))
  }

  /** Chats of one folder (null = those without one), or every one with `all`. */
  async list(folder: string | null, all = false): Promise<ChatSummary[]> {
    const names = await readdir(this.dir).catch(() => [])
    const chats = await Promise.all(names.filter((n) => n.endsWith('.json')).map((n) => this.readFile(join(this.dir, n))))
    return chats
      .filter((c): c is StoredChat => c !== null)
      .filter((c) => all || (folder === null || c.folder === null ? folder === c.folder : sameFolder(folder, c.folder)))
      .map(({ sessionId, agent, folder, title, lastModified }) => ({ sessionId, agent, folder, title, lastModified }))
  }

  /** Change a chat, or make it: `change` gets what is stored and returns what to store. */
  update(sessionId: string, change: (chat: StoredChat | null) => StoredChat | null): Promise<void> {
    const file = this.file(sessionId)
    const next = (this.queues.get(file) ?? Promise.resolve()).then(async () => {
      const chat = change(await this.readFile(file))
      if (!chat) return
      await mkdir(this.dir, { recursive: true })
      // Written to a side file and renamed, so a crash mid-write can't leave half a file.
      await writeFile(`${file}.tmp`, JSON.stringify(chat))
      await rename(`${file}.tmp`, file)
    })
    const settled = next.catch(() => {}) // a failed save must not stop later ones
    this.queues.set(file, settled)
    return next
  }

  rename(sessionId: string, title: string) {
    return this.update(sessionId, (c) => c && { ...c, title })
  }

  async remove(sessionId: string) {
    await this.queues.get(this.file(sessionId))
    await rm(this.file(sessionId), { force: true })
  }
}

export const titleFrom = (prompt: string) => chatTitle({ firstPrompt: prompt, summary: '' })
