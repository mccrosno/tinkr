// The agent's list_projects and change_project. The sidecar asks the user in between: first
// `checkProject`, which says what the change would do (and refuses one that can't happen, so the
// user is never asked about it), then `changeProject` once they have said yes.

import { CHAT_PROJECT_LIMITS, type ProjectChange } from '@shared/chatProject'
import { isFileName, type ChatProject, type Members } from '../chat/projects'
import { baseName, joinPath, samePath } from '../workspace/fs'

/** The part of `chatProjects` (app/deps.projects.ts) this uses; tests give a stand-in. */
export interface ProjectStoreLike {
  all(): ChatProject[]
  get(id: string | null | undefined): ChatProject | undefined
  members(): Members
  of(sessionId: string | null): string | null
  create(name: string): ChatProject | null
  change(id: string, changes: Partial<Omit<ChatProject, 'id'>>): void
  delete(id: string): Promise<void>
  addFolder(id: string, folder: string): void
  removeFolder(id: string, folder: string): void
  addFile(id: string, name: string, bytes: Uint8Array): Promise<unknown>
  removeFile(id: string, name: string, inFolder?: boolean): Promise<void>
  renameFile(id: string, name: string, newName: string, inFolder?: boolean): Promise<void>
  /** The added files as on disk, with the saved list brought into line; their names. */
  syncFiles(id: string): Promise<string[]>
  /** The files at the top of the project's own folder. */
  folderFiles(id: string): Promise<string[]>
}

/** What it needs of the file system. A path that isn't there is `null`. */
export interface ProjectFiles {
  stat(path: string): Promise<{ isDirectory: boolean; isFile: boolean; size: number } | null>
  readFile(path: string): Promise<Uint8Array>
}

/** What the project tools need from the chat store. */
export interface ProjectToolDeps {
  projects: ProjectStoreLike
  files: ProjectFiles
  /** The asking chat's saved session id, or null if it has none yet. */
  asking: string | null
  /** A chat the agent named (a session id, or the id start_chat returned), as a session id. */
  findChat(name: string): string | undefined
  titleOf(sessionId: string): string
  moveToProject(sessionId: string, project: string | null): void
}

export interface ProjectReport {
  text: string
  isError: boolean
}

/** A change that can happen: what the user is asked about, and how to do it. */
type Plan = { error: string } | { summary: string; run(): Promise<string> }

/** The biggest file the agent may copy in, as for a file a plugin writes. */
const FILE_BYTES = 20 * 1024 * 1024

const quote = (s: string) => `"${s}"`

/** A project by id, or by its exact name when only one has it. */
export function findProject(projects: Pick<ProjectStoreLike, 'all'>, name: string | undefined): { id: string; name: string } | string {
  const wanted = (name ?? '').trim()
  if (!wanted) return 'Name the project, by id or exact name (list_projects shows them).'
  const all = projects.all()
  const byId = all.find((p) => p.id === wanted)
  if (byId) return byId
  const named = all.filter((p) => p.name.toLowerCase() === wanted.toLowerCase())
  if (named.length === 1) return named[0]
  return named.length > 1 ? `Several projects are named "${wanted}": use the id (list_projects).` : `There is no project "${wanted}" (list_projects shows them).`
}

/**
 * The user's projects. The asking chat's own project is given with its About; the others without it.
 * `files` is what is on disk now (the saved list is brought into line first); each project's chats
 * are listed by id and title, so they can be renamed, nested or moved.
 */
export async function listProjects(deps: ProjectToolDeps): Promise<ProjectReport> {
  const members = deps.projects.members()
  const own = deps.projects.of(deps.asking)
  const list = await Promise.all(
    deps.projects.all().map(async (p) => {
      const chats = Object.keys(members).filter((c) => members[c] === p.id)
      const added = await deps.projects.syncFiles(p.id).catch(() => p.files)
      const inFolder = p.home ? await deps.projects.folderFiles(p.id).catch(() => []) : []
      return {
        id: p.id,
        name: p.name,
        ...(p.id === own ? { thisChat: true, about: p.about } : { aboutCharacters: p.about.length }),
        folders: p.folders,
        ...(p.home ? { projectFolder: p.home, projectFolderFiles: inFolder } : {}),
        files: added,
        chatCount: chats.length,
        chats: chats.map((id) => ({ id, title: deps.titleOf(id) })),
      }
    }),
  )
  return { text: list.length ? JSON.stringify(list, null, 1) : 'There are no chat projects yet. change_project with op "create" makes one.', isError: false }
}

async function plan(ask: ProjectChange, deps: ProjectToolDeps): Promise<Plan> {
  const text = (ask.text ?? '').replace(/\r\n/g, '\n').trim()
  const name = (ask.name ?? '').trim()

  if (ask.op === 'create') {
    if (!name) return { error: 'Give the new project a `name`.' }
    if (text.length > CHAT_PROJECT_LIMITS.about) return { error: `The About text is ${text.length} characters; a project keeps at most ${CHAT_PROJECT_LIMITS.about}.` }
    if (deps.projects.all().length >= CHAT_PROJECT_LIMITS.projects) return { error: `Tinkr keeps at most ${CHAT_PROJECT_LIMITS.projects} projects.` }
    return {
      summary: `Create the project ${quote(name)}${text ? `, with this About:\n\n${text}` : ''}`,
      async run() {
        const made = deps.projects.create(name)
        if (!made) throw new Error('the project could not be made')
        if (text) deps.projects.change(made.id, { about: text })
        return `Created the project ${quote(made.name)} (id ${made.id}).`
      },
    }
  }

  // Moving a chat out of every project is the one change with no project to find.
  if (ask.op === 'move_chat') {
    const target = (ask.project ?? '').trim()
    const chat = ask.chatId ? deps.findChat(ask.chatId) : (deps.asking ?? undefined)
    if (!chat) return { error: ask.chatId ? 'There is no saved chat with that id. Use chats_search to find one.' : 'This chat has no saved session yet, so it can’t be moved. Name another chat with `chat_id`.' }
    const into = target ? findProject(deps.projects, target) : null
    if (typeof into === 'string') return { error: into }
    const from = deps.projects.get(deps.projects.of(chat))
    if (!into && !from) return { error: 'That chat is in no project already.' }
    if (into && from?.id === into.id) return { error: `That chat is already in ${quote(into.name)}.` }
    const title = deps.titleOf(chat)
    return {
      summary: `Move the chat ${quote(title)} ${into ? `into the project ${quote(into.name)}` : `out of the project ${quote(from!.name)}`}${from && into ? ` (from ${quote(from.name)})` : ''}, with the chats nested under it`,
      async run() {
        deps.moveToProject(chat, into?.id ?? null)
        return into ? `Moved into ${quote(into.name)}.` : 'Moved out of its project.'
      },
    }
  }

  const found = findProject(deps.projects, ask.project)
  if (typeof found === 'string') return { error: found }
  const project = deps.projects.get(found.id)!
  const p = quote(project.name)

  switch (ask.op) {
    case 'rename':
      if (!name) return { error: 'Give the new `name`.' }
      return { summary: `Rename the project ${p} to ${quote(name)}`, async run() { deps.projects.change(project.id, { name: name.slice(0, CHAT_PROJECT_LIMITS.name) }); return `Renamed to ${quote(name)}.` } }

    case 'set_about':
    case 'append_about': {
      if (!text) return { error: 'Give the About `text`.' }
      const joined = ask.op === 'append_about' && project.about.trim() ? `${project.about.trimEnd()}\n\n${text}` : text
      if (joined.length > CHAT_PROJECT_LIMITS.about) {
        return { error: `That would make the About ${joined.length} characters; a project keeps at most ${CHAT_PROJECT_LIMITS.about}. It is ${project.about.length} now. Shorten it.` }
      }
      const verb = ask.op === 'append_about' ? `Add to the About of ${p} (now ${project.about.length} characters)` : `Replace the About of ${p} (now ${project.about.length} characters) with`
      return { summary: `${verb}:\n\n${text}`, async run() { deps.projects.change(project.id, { about: joined }); return `The About of ${p} is now ${joined.length} characters.` } }
    }

    case 'delete': {
      const chats = Object.values(deps.projects.members()).filter((id) => id === project.id).length
      return {
        summary: `Delete the project ${p}. Its ${chats} chat${chats === 1 ? '' : 's'} and ${project.folders.length} folder${project.folders.length === 1 ? '' : 's'} stay; its memories and its ${project.files.length} added file${project.files.length === 1 ? '' : 's'} are deleted${project.home ? `. Its project folder (${project.home}) and what is in it stay` : ''}`,
        async run() { await deps.projects.delete(project.id); return `Deleted ${p}.` },
      }
    }

    case 'add_folder':
    case 'remove_folder': {
      const folder = (ask.folder ?? '').trim()
      if (!folder) return { error: 'Give the `folder`.' }
      if (ask.op === 'remove_folder') {
        if (!project.folders.some((f) => samePath(f, folder))) return { error: `${p} doesn’t have that folder. It has: ${project.folders.join(', ') || 'none'}.` }
        return { summary: `Take the folder ${folder} out of ${p}`, async run() { deps.projects.removeFolder(project.id, folder); return 'Folder removed.' } }
      }
      const info = await deps.files.stat(folder)
      if (!info?.isDirectory) return { error: `${folder} isn’t a folder that exists. Give a full path.` }
      const elsewhere = deps.projects.all().find((x) => x.id !== project.id && x.folders.some((f) => samePath(f, folder)))
      return {
        summary: `Add the folder ${folder} to ${p}${elsewhere ? ` (it leaves ${quote(elsewhere.name)}, since a folder is in one project)` : ''}`,
        async run() { deps.projects.addFolder(project.id, folder); return 'Folder added.' },
      }
    }

    case 'add_file': {
      // `path`, `paths` or both. All are checked before the user is asked, and one that
      // can't be copied refuses the lot, so a yes is a yes to exactly what was shown.
      const wanted = [ask.path ?? '', ...(ask.paths ?? [])].map((x) => x.trim()).filter(Boolean)
      const list = wanted.filter((x, i) => wanted.findIndex((y) => samePath(x, y)) === i)
      if (!list.length) return { error: 'Give the `path` of the file, or `paths` for several.' }
      if (list.length > CHAT_PROJECT_LIMITS.addAtOnce) return { error: `That is ${list.length} files; add at most ${CHAT_PROJECT_LIMITS.addAtOnce} at a time.` }
      for (const path of list) {
        // The card shows one file per line, so a name can't be allowed to look like two.
        if (/[\r\n]/.test(path)) return { error: 'A path can’t contain a line break.' }
        const info = await deps.files.stat(path)
        if (!info?.isFile) return { error: `${path} isn’t a file that exists. Give a full path.` }
        if (info.size > FILE_BYTES) return { error: `${path} is ${Math.ceil(info.size / 1024 / 1024)} MB; the most is ${FILE_BYTES / 1024 / 1024} MB.` }
      }
      const where = project.home ? `the project folder of ${p} (${project.home})` : p
      return {
        summary: list.length === 1 ? `Copy the file ${list[0]} into ${where}` : `Copy ${list.length} files into ${where}:\n\n${list.join('\n')}`,
        async run() {
          const added: string[] = []
          for (const path of list) {
            try {
              const as = await deps.projects.addFile(project.id, baseName(path), await deps.files.readFile(path))
              added.push(typeof as === 'string' ? as : baseName(path))
            } catch (e) {
              if (!added.length) throw e
              throw new Error(`only ${added.length} of ${list.length} files were added (${added.join(', ')}). ${path}: ${e instanceof Error ? e.message : String(e)}`)
            }
          }
          return `Added ${added.join(', ')}.`
        },
      }
    }

    case 'rename_file': {
      const file = (ask.file ?? '').trim()
      const to = (ask.newName ?? '').trim()
      if (!file) return { error: 'Give the `file` to rename (its name in the project).' }
      if (!to) return { error: 'Give the `new_name`.' }
      if (!isFileName(to)) return { error: 'The new name must be a file name only: no folders (no slash or backslash), and none of : * ? " < > |.' }
      const parts = file.split('/')
      const last = parts[parts.length - 1]!
      if (last === to) return { error: `That file is already called "${to}".` }
      // A file renamed outside Tinkr is found under its new name, not the old one.
      const added = await deps.projects.syncFiles(project.id).catch(() => project.files)
      if (added.includes(file)) {
        if (added.some((f) => f.toLowerCase() === to.toLowerCase() && f !== file)) return { error: `${p} already has a file named "${to}".` }
        return { summary: `Rename the file ${quote(file)} in ${p} to ${quote(to)}`, async run() { await deps.projects.renameFile(project.id, file, to); return `Renamed to ${quote(to)}.` } }
      }
      if (project.home && parts.length <= 2 && parts.every(isFileName)) {
        const from = parts.reduce(joinPath, project.home)
        if (!(await deps.files.stat(from))?.isFile) return { error: `${p} has no file "${file}". It has: ${[...added, ...(await deps.projects.folderFiles(project.id).catch(() => []))].join(', ') || 'none'}.` }
        const target = joinPath(parts.length === 2 ? joinPath(project.home, parts[0]!) : project.home, to)
        if (last.toLowerCase() !== to.toLowerCase() && (await deps.files.stat(target))) return { error: `The project folder of ${p} already has a file named "${to}".` }
        return { summary: `Rename the file ${from} in the project folder of ${p} to ${quote(to)}`, async run() { await deps.projects.renameFile(project.id, file, to, true); return `Renamed to ${quote(to)}.` } }
      }
      return { error: `${p} doesn’t have a file named "${file}". It has: ${added.join(', ') || 'none'}.` }
    }

    case 'remove_file': {
      const file = (ask.file ?? '').trim()
      // A file renamed or deleted outside Tinkr is no longer listed under its old name.
      const added = await deps.projects.syncFiles(project.id).catch(() => project.files)
      const parts = file.split('/')
      // A file of the project folder: its name, or "gallery/name".
      if (!added.includes(file) && project.home && parts.length <= 2 && parts.every(isFileName)) {
        const path = parts.reduce(joinPath, project.home)
        if (!(await deps.files.stat(path))?.isFile) return { error: `The project folder of ${p} has no file "${file}".` }
        return { summary: `Delete the file ${path} from the project folder of ${p}`, async run() { await deps.projects.removeFile(project.id, file, true); return 'File deleted.' } }
      }
      if (!added.includes(file)) return { error: `${p} doesn’t have a file named "${file}". It has: ${added.join(', ') || 'none'}.` }
      return { summary: `Delete the file ${quote(file)} from ${p}`, async run() { await deps.projects.removeFile(project.id, file); return 'File removed.' } }
    }
  }
}

/** Before the user is asked: what it would do, in `text`, or why it can't. */
export async function checkProject(ask: ProjectChange, deps: ProjectToolDeps): Promise<ProjectReport> {
  const planned = await plan(ask, deps)
  return 'error' in planned ? { text: planned.error, isError: true } : { text: planned.summary, isError: false }
}

/** The user has said yes. Planned again, since what the check saw may have changed. */
export async function changeProject(ask: ProjectChange, deps: ProjectToolDeps): Promise<ProjectReport> {
  const planned = await plan(ask, deps)
  if ('error' in planned) return { text: planned.error, isError: true }
  try {
    return { text: await planned.run(), isError: false }
  } catch (e) {
    return { text: `Not done: ${e instanceof Error ? e.message : String(e)}`, isError: true }
  }
}
