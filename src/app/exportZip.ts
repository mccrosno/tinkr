// A chat, or a chat project with its chats, as a zip the user can keep or hand on. Each chat is
// there twice: `chat.md` to read, `chat.json` for a program. Pictures, sound and pages are files
// next to them. Everything it reads comes in through `ExportSource`, so tests give a stand-in.

import { strToU8, zipSync, type Zippable } from 'fflate'
import type { AgentId } from '@shared/agents'
import type { Artifact, ChatSummary, HistoryItem } from '@shared/protocol'
import type { ChatProject, Members } from '../chat/projects'
import type { ExportCard } from './exportCards'

export interface ExportSource {
  /** Every saved chat, of every folder. */
  listChats(): Promise<ChatSummary[]>
  loadChat(sessionId: string, folder: string | null): Promise<{ items: HistoryItem[]; agent?: AgentId }>
  /** The data (base64) of a card `loadChat` left for later; null if it's gone. */
  loadCard(sessionId: string, cardId: string): Promise<string | null>
  project(id: string): ChatProject | undefined
  members(): Members
  /** The bytes of a file added to a project; null if it can't be read. */
  projectFile(projectId: string, name: string): Promise<Uint8Array | null>
  /** The documents and media in a project's folder; null bytes for one too big or unreadable. */
  folderFiles?(projectId: string): Promise<{ name: string; bytes: Uint8Array | null }[]>
  /** A project's memories, each as its Markdown file. */
  projectMemories(projectId: string): Promise<{ id: string; text: string }[]>
  now(): Date
  /** What the cards in a reply add: their state, and the data of those that read files. */
  cards?(text: string, folder: string | null): Promise<ExportCard[]>
}

export interface Export {
  /** A file name for it, without a folder, ending in ".zip". */
  name: string
  bytes: Uint8Array
  /** What went in, and what couldn't be read, in a sentence or two. */
  report: string
}

const AGENT_NAMES: Record<AgentId, string> = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', grok: 'Grok', opencode: 'OpenCode' }

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg',
  'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/mp4': 'm4a', 'audio/aac': 'aac',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'application/pdf': 'pdf', 'text/plain': 'txt', 'text/csv': 'csv',
}

/** A title as one file or folder name that every system takes, and that can't climb out of a folder. */
export function safeName(title: string, fallback = 'chat'): string {
  const clean = title
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .replace(/^[. ]+|[. ]+$/g, '')
  if (!clean) return fallback
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? `_${clean}` : clean
}

/** `name`, or `name (2)`, `name (3)`… until it isn't taken, keeping any extension. */
function unused(taken: Set<string>, name: string): string {
  const dot = name.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  let next = name
  for (let n = 2; taken.has(next.toLowerCase()); n++) next = `${stem} (${n})${ext}`
  taken.add(next.toLowerCase())
  return next
}

function fromBase64(data: string): Uint8Array {
  const text = atob(data)
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
  return bytes
}

/** Pictures, sound and video are compressed already: storing them is as small and much quicker. */
const stored = (bytes: Uint8Array): Zippable[string] => [bytes, { level: 0 }]

/** A Markdown link to a file in the export; spaces and brackets would end the link early. */
const link = (path: string) => path.split('/').map((part) => encodeURIComponent(part).replace(/\(/g, '%28').replace(/\)/g, '%29')).join('/')

interface ChatFiles {
  files: Zippable
  /** Pictures and other cards whose data was gone. */
  missing: number
}

async function chatFiles(chat: ChatSummary, source: ExportSource): Promise<ChatFiles> {
  const { items, agent } = await source.loadChat(chat.sessionId, chat.folder)
  const who = AGENT_NAMES[agent ?? chat.agent ?? 'claude']
  const files: Zippable = {}
  const taken = new Set<string>()
  let missing = 0

  /** Put a file in `attachments/` and give back where it is. */
  function attach(name: string, mediaType: string, bytes: Uint8Array): string {
    const ext = EXTENSIONS[mediaType]
    const base = safeName(name, 'file')
    const path = `attachments/${unused(taken, !ext || base.toLowerCase().endsWith(`.${ext}`) ? base : `${base}.${ext}`)}`
    files[path] = mediaType.startsWith('text/') ? bytes : stored(bytes)
    return path
  }

  const lines: string[] = [
    `# ${chat.title}`,
    '',
    `Exported from Tinkr on ${source.now().toLocaleString()}. Agent: ${who}.${chat.folder ? ` Folder: ${chat.folder}` : ''}`,
  ]
  const json: unknown[] = []
  let speaker = ''
  let inTools = false
  const say = (name: string) => {
    if (speaker !== name) lines.push('', `## ${name}`)
    speaker = name
  }
  const block = (text: string) => {
    lines.push('', text)
    inTools = false
  }

  async function card(artifact: Artifact) {
    say(who)
    if (artifact.kind === 'memory') {
      json.push({ kind: 'artifact', artifact })
      block(`*Memory ${artifact.action}: ${artifact.title}*`)
      return
    }
    if (artifact.kind === 'html') {
      const path = attach(`${artifact.title || 'page'}.html`, 'text/html', strToU8(artifact.html))
      json.push({ kind: 'artifact', artifact: { id: artifact.id, kind: 'html', title: artifact.title, file: path } })
      block(`[Page: ${artifact.title || 'untitled'}](${link(path)})`)
      return
    }
    const data = artifact.data || (artifact.later ? await source.loadCard(chat.sessionId, artifact.id).catch(() => null) : null)
    const title = artifact.title || artifact.kind
    const path = data ? attach(title, artifact.mediaType, fromBase64(data)) : null
    if (!path) missing++
    json.push({ kind: 'artifact', artifact: { id: artifact.id, kind: artifact.kind, title: artifact.title, mediaType: artifact.mediaType, file: path } })
    block(!path ? `*${title} (no longer saved)*` : `${artifact.kind === 'image' ? '!' : ''}[${title}](${link(path)})`)
  }

  for (const item of items) {
    switch (item.kind) {
      case 'user': {
        say('You')
        if (item.text) block(item.text)
        const attachments = item.attachments.map((a) => {
          const path = a.data ? attach(a.name, a.mediaType, fromBase64(a.data)) : null
          block(path ? `${a.mediaType.startsWith('image/') ? '!' : ''}[${a.name}](${link(path)})` : `*Attached: ${a.name}*`)
          return { name: a.name, mediaType: a.mediaType, file: path }
        })
        json.push({ kind: 'user', text: item.text, attachments })
        break
      }
      case 'assistant': {
        say(who)
        block(item.text)
        const cards = (await source.cards?.(item.text, chat.folder)) ?? []
        const kept = cards.map((c) => {
          const title = c.title || c.name
          const path = c.csv === null ? null : attach(`${title}.csv`, 'text/csv', strToU8(c.csv))
          if (path) block(`[Data of "${title}" when exported](${link(path)})`)
          return { name: c.name, title: c.title, state: c.state, data: path }
        })
        json.push(kept.length ? { ...item, cards: kept } : item)
        break
      }
      case 'tool': {
        say(who)
        // Tool calls in a row are one list.
        const line = `- \`${item.name}\` ${item.summary.replace(/\s+/g, ' ')}${item.isError ? ' (failed)' : ''}`
        if (!inTools) lines.push('')
        lines.push(line)
        inTools = true
        json.push(item)
        break
      }
      case 'artifact':
        await card(item.artifact)
        break
    }
  }

  files['chat.md'] = strToU8(`${lines.join('\n')}\n`)
  files['chat.json'] = strToU8(`${JSON.stringify({ title: chat.title, sessionId: chat.sessionId, agent: agent ?? chat.agent ?? 'claude', folder: chat.folder, lastModified: chat.lastModified, items: json }, null, 2)}\n`)
  return { files, missing }
}

const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? '' : 's'}`
const gone = (missing: number) => (missing ? ` ${count(missing, 'picture or file')} shown in a chat ${missing === 1 ? 'was' : 'were'} no longer saved.` : '')

/** One saved chat. Throws if there is no chat with that id. */
export async function exportChat(sessionId: string, source: ExportSource): Promise<Export> {
  const chat = (await source.listChats()).find((c) => c.sessionId === sessionId)
  if (!chat) throw new Error('that chat isn’t saved yet, or was deleted')
  const { files, missing } = await chatFiles(chat, source)
  return { name: `${safeName(chat.title)}.zip`, bytes: zipSync(files), report: `Exported the chat "${chat.title}".${gone(missing)}` }
}

/**
 * A project: its About, folder names, files, memories and chats. Of its own folder the
 * documents and media go in; the attached folders' contents stay out.
 */
export async function exportProject(projectId: string, source: ExportSource): Promise<Export> {
  const project = source.project(projectId)
  if (!project) throw new Error('there is no such project')
  const files: Zippable = {}

  const keptFiles: string[] = []
  const lostFiles: string[] = []
  for (const name of project.files) {
    const bytes = await source.projectFile(project.id, name)
    if (!bytes) {
      lostFiles.push(name)
      continue
    }
    files[`files/${safeName(name, 'file')}`] = bytes
    keptFiles.push(name)
  }

  const inFolder: string[] = []
  const zipPath = (name: string) => `project-folder/${name.split('/').map((part) => safeName(part, 'file')).join('/')}`
  for (const { name, bytes } of (await source.folderFiles?.(project.id)) ?? []) {
    if (!bytes) {
      lostFiles.push(name)
      continue
    }
    files[zipPath(name)] = bytes
    inFolder.push(name)
  }

  const memories = await source.projectMemories(project.id)
  for (const memory of memories) files[`memory/${safeName(memory.id, 'memory')}.md`] = strToU8(memory.text)

  const members = source.members()
  const wanted = new Set(Object.keys(members).filter((id) => members[id] === project.id))
  const chats = (await source.listChats()).filter((c) => wanted.has(c.sessionId)).sort((a, b) => b.lastModified - a.lastModified)
  const taken = new Set<string>()
  const listed: string[] = []
  const unread: string[] = []
  let missing = 0
  for (const chat of chats) {
    let read: ChatFiles
    try {
      read = await chatFiles(chat, source)
    } catch {
      unread.push(chat.title)
      continue
    }
    const folder = unused(taken, safeName(chat.title))
    for (const [path, value] of Object.entries(read.files)) files[`chats/${folder}/${path}`] = value
    listed.push(`- [${chat.title}](${link(`chats/${folder}/chat.md`)})`)
    missing += read.missing
  }

  const section = (title: string, body: string[]) => (body.length ? ['', `## ${title}`, '', ...body] : [])
  files['project.md'] = strToU8(`${[
    `# ${project.name}`,
    '',
    `Exported from Tinkr on ${source.now().toLocaleString()}.`,
    ...section('About', project.about.trim() ? [project.about.trim()] : []),
    ...section('Folders (their contents aren’t in this export)', project.folders.map((f) => `- ${f}`)),
    ...section('Files', keptFiles.map((f) => `- [${f}](${link(`files/${safeName(f, 'file')}`)})`)),
    ...section('Project folder', inFolder.map((f) => `- [${f}](${link(zipPath(f))})`)),
    ...section('Chats', listed),
  ].join('\n')}\n`)
  files['project.json'] = strToU8(`${JSON.stringify({ name: project.name, about: project.about, folders: project.folders, files: keptFiles, projectFolder: inFolder }, null, 2)}\n`)

  const problems = [
    lostFiles.length ? ` Couldn’t read the file${lostFiles.length === 1 ? '' : 's'} ${lostFiles.join(', ')}.` : '',
    unread.length ? ` Couldn’t read ${count(unread.length, 'chat')}: ${unread.join(', ')}.` : '',
    gone(missing),
  ].join('')
  return {
    name: `${safeName(project.name, 'project')}.zip`,
    bytes: zipSync(files),
    report: `Exported the project "${project.name}": ${count(listed.length, 'chat')}, ${count(keptFiles.length + inFolder.length, 'file')} and ${memories.length === 1 ? '1 memory' : `${memories.length} memories`}.${problems}`,
  }
}
