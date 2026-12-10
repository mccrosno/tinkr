// The user's chat projects, saved in settings.json under `chat.projects` and
// `chat.projectMembers`. Like `git.worktrees`, these stay out of `settingsCatalog.ts`:
// membership widens what a chat may read, so agents can't change it. Rules: chat/projects.ts.

import { exists, mkdir, remove, writeFile } from '@tauri-apps/plugin-fs'
import type { ChatProjectContext } from '@shared/chatProject'
import { CHAT_PROJECT_LIMITS, isChatProjectId } from '@shared/chatProject'
import {
  attachFolder, cleanMembers, cleanProjects, freeName, newProjectId, projectForFolder, setMembers,
  type ChatProject, type Members,
} from '../chat/projects'
import { useSettings } from '../stores/settings'
import { joinPath, samePath } from '../workspace/fs'
import { configDir } from './configFolder'
import { scopedThemes } from './scopedThemes'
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
    const project: ChatProject = { id: newProjectId(clean), name: clean, about: '', folders: [], files: [], closed: false, created: Date.now() }
    this.save([...list, project])
    return project
  },
  change(id: string, changes: Partial<Omit<ChatProject, 'id'>>) {
    this.save(this.all().map((p) => (p.id === id ? { ...p, ...changes } : p)))
  },
  /**
   * Its chats go back to the ordinary list; its added files and memories are deleted. Throws,
   * keeping the project, if one of those folders can't be removed. Attached folders aren't touched.
   */
  async delete(id: string) {
    const config = configDir()
    if (config && isChatProjectId(id)) {
      for (const dir of [projectFilesDir(id)!, joinPath(joinPath(joinPath(config, 'memory'), 'chat-projects'), id)]) {
        if (await exists(dir)) await remove(dir, { recursive: true })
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

  /** Copy a file into the project. Throws if it can't be written. */
  async addFile(id: string, name: string, bytes: Uint8Array) {
    const dir = projectFilesDir(id)
    const project = this.get(id)
    if (!dir || !project) throw new Error('the project isn’t available')
    if (project.files.length >= CHAT_PROJECT_LIMITS.files) throw new Error(`a project holds at most ${CHAT_PROJECT_LIMITS.files} files`)
    const free = freeName(project.files, name)
    await mkdir(dir, { recursive: true })
    await writeFile(joinPath(dir, free), bytes)
    this.change(id, { files: [...(this.get(id)?.files ?? []), free] })
  },
  async removeFile(id: string, name: string) {
    const dir = projectFilesDir(id)
    this.change(id, { files: (this.get(id)?.files ?? []).filter((f) => f !== name) })
    if (dir) await remove(joinPath(dir, name)).catch(() => {})
  },

  /** What a turn of a chat in the project is told. */
  context(id: string | null): ChatProjectContext | undefined {
    const project = this.get(id)
    if (!project) return undefined
    const dir = projectFilesDir(project.id)
    const members = this.members()
    return {
      id: project.id,
      name: project.name,
      about: project.about,
      chats: Object.keys(members).filter((c) => members[c] === project.id).slice(-CHAT_PROJECT_LIMITS.chats),
      files: dir ? project.files.map((f) => joinPath(dir, f)) : [],
    }
  },
}

/** What plugins may know of the projects (`api.projects`): no About, memories or files. */
export function projectSummaries() {
  const members = chatProjects.members()
  return chatProjects.all().map((p) => ({ id: p.id, name: p.name, folders: [...p.folders], chats: Object.keys(members).filter((c) => members[c] === p.id) }))
}
