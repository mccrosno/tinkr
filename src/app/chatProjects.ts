// The user's chat projects, saved in settings.json under `chat.projects` and
// `chat.projectMembers`. Like `git.worktrees`, these stay out of `settingsCatalog.ts`:
// membership widens what a chat may read, so agents can't change it. Rules: chat/projects.ts.

import { host } from '../host'
import type { ChatProjectContext, ChatProjectEntry } from '@shared/chatProject'
import { CHAT_PROJECT_LIMITS, isChatProjectId } from '@shared/chatProject'
import { folderProblem } from '@shared/projectFolder'
import {
  attachFolder, cleanMembers, cleanProjects, freeName, isFileName, newProjectId, projectForFolder, setMembers,
  type ChatProject, type Members,
} from '../chat/projects'
import { useSettings } from '../stores/settings'
import { joinPath, samePath } from '../workspace/fs'
import { configDir } from './configFolder'
import { scopedThemes } from './scopedThemes'
import { grantFolder, userHome, writeIntoFolder } from './projectFolder'
import { recordFor } from './worktreeRecords'

const PROJECTS = 'chat.projects'
const MEMBERS = 'chat.projectMembers'

/** Where a project's added files are kept; null before the config folder is open. */
export function projectFilesDir(id: string): string | null {
  const dir = configDir()
  return dir ? joinPath(joinPath(dir, 'chat-projects'), id) : null
}

export const chatProjects = {
  all: (): ChatProject[] => cleanProjects(useSettings().appValue<unknown>(PROJECTS, [])),
  get(id: string | null | undefined): ChatProject | undefined {
    return id ? this.all().find((p) => p.id === id) : undefined
  },
  save(list: readonly ChatProject[]) {
    useSettings().setAppValue(PROJECTS, list.length ? list.map((p) => ({ ...p })) : undefined)
  },

  members: (): Members => cleanMembers(useSettings().appValue<unknown>(MEMBERS, {})),
  saveMembers(members: Members) {
    useSettings().setAppValue(MEMBERS, Object.keys(members).length ? { ...members } : undefined)
  },
  /** The project a saved chat is in, or null. */
  of(sessionId: string | null): string | null {
    const id = sessionId ? this.members()[sessionId] : undefined
    return id && this.get(id) ? id : null
  },
  put(sessionIds: readonly string[], project: string | null) {
    this.saveMembers(setMembers(this.members(), sessionIds, project))
  },
  /** The project a new chat in `folder` joins, or null. */
  forFolder(folder: string | null): string | null {
    return projectForFolder(this.all(), folder, recordFor(folder)?.source)?.id ?? null
  },

  /** A new project, or null if there are as many as Tinkr keeps. */
  create(name: string): ChatProject | null {
    const list = this.all()
    const clean = name.trim().slice(0, CHAT_PROJECT_LIMITS.name)
    if (!clean || list.length >= CHAT_PROJECT_LIMITS.projects) return null
    const project: ChatProject = { id: newProjectId(clean), name: clean, about: '', folders: [], files: [], home: '', closed: false, created: Date.now() }
    this.save([...list, project])
    return project
  },
  /** Move a project so it's listed just before `before` (last for null). */
  moveBefore(id: string, before: string | null) {
    const list = this.all()
    const moving = list.find((p) => p.id === id)
    if (!moving || before === id) return
    const rest = list.filter((p) => p.id !== id)
    const at = before === null ? -1 : rest.findIndex((p) => p.id === before)
    rest.splice(at < 0 ? rest.length : at, 0, moving)
    if (rest.some((p, i) => p.id !== list[i]!.id)) this.save(rest)
  },
  change(id: string, changes: Partial<Omit<ChatProject, 'id'>>) {
    this.save(this.all().map((p) => (p.id === id ? { ...p, ...changes } : p)))
  },
  /**
   * Its chats go back to the ordinary list; its memories, and any added files still in the
   * config folder, are deleted. Throws, keeping the project, if one of those folders can't be
   * removed. The project folder and the attached folders are the user's and aren't touched.
   */
  async delete(id: string) {
    const config = configDir()
    if (config && isChatProjectId(id)) {
      for (const dir of [projectFilesDir(id)!, joinPath(joinPath(joinPath(config, 'memory'), 'chat-projects'), id)]) {
        if (await host.fs.exists({ path: dir })) await host.fs.remove({ path: dir, recursive: true })
      }
    }
    const members = this.members()
    this.saveMembers(setMembers(members, Object.keys(members).filter((c) => members[c] === id), null))
    this.save(this.all().filter((p) => p.id !== id))
    scopedThemes.forget('project', id)
  },
  addFolder(id: string, folder: string) {
    this.save(attachFolder(this.all(), id, folder))
  },
  removeFolder(id: string, folder: string) {
    this.change(id, { folders: (this.get(id)?.folders ?? []).filter((f) => !samePath(f, folder)) })
  },

  /**
   * Give the project its folder, making it if need be, and move any added files into it.
   * Throws if the folder can't be used. Returns the names of files that couldn't be moved.
   */
  async setHome(id: string, folder: string): Promise<string[]> {
    const path = folder.replace(/(?<=[^:\\/])[\\/]+$/, '')
    const problem = folderProblem(path, await userHome())
    if (problem) throw new Error(problem)
    const other = this.all().find((p) => p.id !== id && p.home && samePath(p.home, path))
    if (other) throw new Error(`it is already the folder of “${other.name}”`)
    await grantFolder(path, true)
    this.change(id, { home: path })
    return this.moveFiles(id)
  },
  /**
   * Move the added files from the config folder into the project folder. Each old copy is
   * removed only once the new one reads back the same.
   */
  async moveFiles(id: string): Promise<string[]> {
    const dir = projectFilesDir(id)
    const home = this.get(id)?.home
    if (!dir || !home) return []
    await grantFolder(home)
    const failed: string[] = []
    for (const name of [...(this.get(id)?.files ?? [])]) {
      try {
        const bytes = await host.fs.readFile({ path: joinPath(dir, name) })
        const moved = joinPath(home, await writeIntoFolder(home, name, bytes))
        const copy = await host.fs.readFile({ path: moved })
        if (copy.length !== bytes.length || copy.some((b, i) => b !== bytes[i])) throw new Error('the copy differs')
        this.change(id, { files: (this.get(id)?.files ?? []).filter((f) => f !== name) })
        await host.fs.remove({ path: joinPath(dir, name) }).catch(() => {})
      } catch {
        failed.push(name)
      }
    }
    return failed
  },

  /** Copy a file into the project, never over another. Throws if it can't be written. */
  async addFile(id: string, name: string, bytes: Uint8Array): Promise<string> {
    const project = this.get(id)
    if (!project) throw new Error('the project isn’t available')
    if (project.home) {
      await grantFolder(project.home, true)
      return writeIntoFolder(project.home, name, bytes)
    }
    const dir = projectFilesDir(id)
    if (!dir) throw new Error('the project isn’t available')
    if (project.files.length >= CHAT_PROJECT_LIMITS.files) throw new Error(`a project holds at most ${CHAT_PROJECT_LIMITS.files} files`)
    const free = freeName(project.files, name)
    await host.fs.mkdir({ path: dir, recursive: true })
    await host.fs.writeFile({ path: joinPath(dir, free), data: bytes })
    this.change(id, { files: [...(this.get(id)?.files ?? []), free] })
    return free
  },
  /**
   * Delete a project's file: an added one, or with `inFolder` one in its folder
   * ("gallery/map.png"). The two can share a name, so the caller says which.
   */
  async removeFile(id: string, name: string, inFolder = false) {
    const project = this.get(id)
    if (!inFolder && project?.files.includes(name)) {
      const dir = projectFilesDir(id)
      this.change(id, { files: project.files.filter((f) => f !== name) })
      if (dir) await host.fs.remove({ path: joinPath(dir, name) }).catch(() => {})
      return
    }
    const parts = name.split('/')
    if (!project?.home || parts.length > 2 || !parts.every(isFileName)) return
    await grantFolder(project.home)
    // Through a linked subfolder, the file would be somewhere else altogether.
    if (parts.length === 2 && (await host.fs.readDir({ path: project.home })).find((e) => e.name === parts[0])?.isSymlink) {
      throw new Error(`“${parts[0]}” is a link to another folder, so Tinkr won’t delete through it`)
    }
    await host.fs.remove({ path: parts.reduce(joinPath, project.home) })
  },

  /**
   * The added files as they are on disk, the list in the settings brought into line with them
   * (a file renamed or deleted outside Tinkr is no longer listed under its old name). If the
   * folder can't be read the list is left alone. Returns the names, sorted.
   */
  async syncFiles(id: string): Promise<string[]> {
    const project = this.get(id)
    if (!project) return []
    const dir = projectFilesDir(id)
    if (!dir) return project.files
    let onDisk: string[]
    try {
      onDisk = (await host.fs.exists({ path: dir })) ? (await host.fs.readDir({ path: dir })).filter((e) => e.isFile && !e.isSymlink && isFileName(e.name)).map((e) => e.name).sort() : []
    } catch {
      return project.files
    }
    onDisk = onDisk.slice(0, CHAT_PROJECT_LIMITS.files)
    const listed = [...project.files].sort()
    if (onDisk.length !== listed.length || onDisk.some((n, i) => n !== listed[i])) this.change(id, { files: onDisk })
    return onDisk
  },
  /** The files at the top of the project's own folder (none without one), sorted. */
  async folderFiles(id: string): Promise<string[]> {
    const home = this.get(id)?.home
    if (!home) return []
    await grantFolder(home)
    return (await host.fs.readDir({ path: home }).catch(() => [])).filter((e) => e.isFile && !e.isSymlink && isFileName(e.name)).map((e) => e.name).sort()
  },
  /**
   * Give a project's file another name, never over another file. As for `removeFile`, `name` is
   * an added file, or with `inFolder` one in the project's folder ("gallery/map.png"); `newName`
   * is a name only, and the file stays where it is. Throws if it can't be done.
   */
  async renameFile(id: string, name: string, newName: string, inFolder = false) {
    const project = this.get(id)
    if (!project) throw new Error('the project isn’t available')
    if (!isFileName(newName)) throw new Error('the new name must be a file name, with no folder in it')
    const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
    if (!inFolder && project.files.includes(name)) {
      const dir = projectFilesDir(id)
      if (!dir) throw new Error('the project isn’t available')
      if (!sameName(name, newName) && (project.files.some((f) => sameName(f, newName)) || (await host.fs.exists({ path: joinPath(dir, newName) })))) throw new Error(`there is already a file called “${newName}”`)
      await host.fs.rename({ from: joinPath(dir, name), to: joinPath(dir, newName) })
      this.change(id, { files: (this.get(id)?.files ?? []).map((f) => (f === name ? newName : f)) })
      return
    }
    const parts = name.split('/')
    if (!project.home || parts.length > 2 || !parts.every(isFileName)) throw new Error(`the project has no file “${name.slice(0, 80)}”`)
    await grantFolder(project.home, true)
    const parent = parts.length === 2 ? joinPath(project.home, parts[0]!) : project.home
    if (parts.length === 2 && (await host.fs.readDir({ path: project.home })).find((e) => e.name === parts[0])?.isSymlink) {
      throw new Error(`“${parts[0]}” is a link to another folder, so Tinkr won’t rename through it`)
    }
    const to = joinPath(parent, newName)
    if (!sameName(parts[parts.length - 1]!, newName) && (await host.fs.exists({ path: to }))) throw new Error(`there is already a file called “${newName}”`)
    await host.fs.rename({ from: joinPath(parent, parts[parts.length - 1]!), to })
  },

  /** Every project's id, name and chats, which a turn is told so chats_search can filter by project. */
  index(): ChatProjectEntry[] {
    const members = this.members()
    const byProject = new Map<string, string[]>()
    for (const [chat, project] of Object.entries(members)) byProject.set(project, [...(byProject.get(project) ?? []), chat])
    return this.all().map((p) => ({ id: p.id, name: p.name, chats: (byProject.get(p.id) ?? []).slice(-CHAT_PROJECT_LIMITS.chats) }))
  },

  /** What a turn of a chat in the project is told. */
  context(id: string | null): ChatProjectContext | undefined {
    const project = this.get(id)
    if (!project) return undefined
    const dir = projectFilesDir(project.id)
    const members = this.members()
    // So the review and editor can show what the turn changes there.
    if (project.home) void grantFolder(project.home).catch(() => {})
    return {
      id: project.id,
      name: project.name,
      about: project.about,
      chats: Object.keys(members).filter((c) => members[c] === project.id).slice(-CHAT_PROJECT_LIMITS.chats),
      files: dir ? project.files.map((f) => joinPath(dir, f)) : [],
      ...(project.home ? { home: project.home } : {}),
    }
  },
}

/** What plugins may know of the projects (`api.projects`): no About, memories or file names. */
export function projectSummaries() {
  const members = chatProjects.members()
  return chatProjects.all().map((p) => ({ id: p.id, name: p.name, folders: [...p.folders], home: p.home || null, chats: Object.keys(members).filter((c) => members[c] === p.id) }))
}

const MAX_READ_CHARS = 200_000

/**
 * The files of a project a plugin with "projects:files" may list: the ones added to it, and
 * the top-level files of its own folder. Not what is in subfolders.
 */
export async function chatProjectFileNames(id: string): Promise<string[]> {
  const project = chatProjects.get(String(id))
  if (!project) throw new Error('no such project')
  const names = new Set(project.files)
  if (project.home) {
    await grantFolder(project.home)
    for (const e of await host.fs.readDir({ path: project.home }).catch(() => [])) if (e.isFile && !e.isSymlink && isFileName(e.name)) names.add(e.name)
  }
  return [...names].sort()
}

/** One of those files as text. Rejects for any other name, or a file that isn't text. */
export async function readChatProjectFile(id: string, name: string): Promise<string> {
  const project = chatProjects.get(String(id))
  if (!project) throw new Error('no such project')
  if (typeof name !== 'string' || !isFileName(name)) throw new Error('give the name of one of the project’s files (no folders)')
  const dir = projectFilesDir(project.id)
  let path: string | null = null
  if (project.files.includes(name) && dir) path = joinPath(dir, name)
  else if (project.home) {
    await grantFolder(project.home)
    const entry = (await host.fs.readDir({ path: project.home }).catch(() => [])).find((e) => e.name === name)
    if (entry?.isFile && !entry.isSymlink) path = joinPath(project.home, name)
  }
  if (!path) throw new Error(`“${name.slice(0, 80)}” isn’t one of the project’s files`)
  const bytes = await host.fs.readFile({ path })
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, MAX_READ_CHARS * 4))
  if (text.includes('\u0000')) throw new Error(`“${name.slice(0, 80)}” isn’t a text file`)
  return text.slice(0, MAX_READ_CHARS)
}
