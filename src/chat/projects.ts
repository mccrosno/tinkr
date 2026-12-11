// The rules of chat projects: named groups of chats the user makes. Pure, so they're tested
// without a page; saving them is app/chatProjects.ts. "Project" elsewhere in the app's code
// means the open folder.

import { CHAT_PROJECT_LIMITS, isChatProjectId } from '@shared/chatProject'
import { folderProblem } from '@shared/projectFolder'
import { samePath } from '../workspace/fs'
import { ancestors, type Links } from './tree'

export interface ChatProject {
  id: string
  name: string
  /** Written by the user; every chat in the project is told it. */
  about: string
  /** New chats in these folders (or worktrees of them) join. A folder is in one project at most. */
  folders: string[]
  /**
   * Names of the files the user added, kept in the config folder. A project with a folder
   * of its own (`home`) has none, unless one couldn't be moved there.
   */
  files: string[]
  /** The project's own folder, for its documents and gallery; '' without one. Only the user sets it. */
  home: string
  /**
   * Which of its folders new chats from the overview start in: one of them, '' for none (they
   * start in the open folder), or not set for the first. See `mainFolder`. Only the user sets it.
   */
  main?: string
  /** Its chats are folded away in the chat list. */
  closed: boolean
  created: number
}

/** Session id → project id. */
export type Members = Readonly<Record<string, string>>

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const strings = (v: unknown, most: number) => (Array.isArray(v) ? [...new Set(v.filter((s): s is string => typeof s === 'string' && !!s))].slice(0, most) : [])
/** A file name with no way out of its folder. */
export const isFileName = (name: string) => !!name && name.length <= 120 && !/[\\/:*?"<>|\u0000-\u001f]/.test(name) && !/^\.+$/.test(name)

/** What was saved, with anything unusable dropped. */
export function cleanProjects(value: unknown): ChatProject[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  return value.flatMap((v) => {
    if (!isRecord(v) || typeof v.id !== 'string' || !isChatProjectId(v.id) || seen.has(v.id) || typeof v.name !== 'string' || !v.name.trim()) return []
    seen.add(v.id)
    return [{
      id: v.id,
      name: v.name.trim().slice(0, CHAT_PROJECT_LIMITS.name),
      about: typeof v.about === 'string' ? v.about.slice(0, CHAT_PROJECT_LIMITS.about) : '',
      folders: strings(v.folders, 20),
      files: strings(v.files, CHAT_PROJECT_LIMITS.files).filter(isFileName),
      home: typeof v.home === 'string' && !folderProblem(v.home, null) ? v.home : '',
      ...(typeof v.main === 'string' ? { main: v.main } : {}),
      closed: v.closed === true,
      created: typeof v.created === 'number' ? v.created : 0,
    }]
  }).slice(0, CHAT_PROJECT_LIMITS.projects)
}

export function cleanMembers(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {}
  return Object.fromEntries(Object.entries(value).filter((e): e is [string, string] => typeof e[1] === 'string' && isChatProjectId(e[1])))
}

/** The project a new chat in `folder` joins; `source` is what a worktree folder was made from. */
export function projectForFolder(projects: readonly ChatProject[], folder: string | null, source?: string): ChatProject | undefined {
  // A project's own folder counts before the folders attached to it.
  const holds = (path: string) =>
    projects.find((p) => p.home && samePath(p.home, path)) ?? projects.find((p) => p.folders.some((f) => samePath(f, path)))
  return (folder ? holds(folder) : undefined) ?? (source ? holds(source) : undefined)
}

/** The folder a new chat in the project starts in, or null for whichever is open. */
export function mainFolder(project: Pick<ChatProject, 'folders' | 'home' | 'main'>): string | null {
  if (project.main === '') return null
  const all = [...project.folders, project.home].filter(Boolean)
  return all.find((f) => !!project.main && samePath(f, project.main)) ?? all[0] ?? null
}

/** Attach a folder to one project, taking it from any other. */
export const attachFolder = (projects: readonly ChatProject[], id: string, folder: string): ChatProject[] =>
  projects.map((p) => {
    const others = p.folders.filter((f) => !samePath(f, folder))
    return { ...p, folders: p.id === id ? [...others, folder] : others }
  })

/** `id` and every chat nested under it. */
export const withNested = (links: Links, id: string) => [id, ...Object.keys(links).filter((c) => ancestors(links, c).includes(id))]

/** The members once those chats are in `project` (null: in none). */
export function setMembers(members: Members, ids: readonly string[], project: string | null): Record<string, string> {
  const next = { ...members }
  for (const id of ids) {
    if (project) next[id] = project
    else delete next[id]
  }
  return next
}

/** A new project's id: from its name, plus enough to be its own. */
export function newProjectId(name: string, random = Math.random().toString(36).slice(2, 8)): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '')
  return `${slug || 'project'}-${random}`
}

/** A name for an added file that isn't taken: "art.png", then "art 2.png". */
export function freeName(taken: readonly string[], wanted: string): string {
  const clean = wanted.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/^\.+/, '').slice(-100) || 'file'
  const dot = clean.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, '']
  const used = new Set(taken.map((n) => n.toLowerCase()))
  let name = clean
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${stem} ${n}${ext}`
  return name
}
