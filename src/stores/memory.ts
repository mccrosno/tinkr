// Shared memory as Settings shows it: the Markdown files under the config folder's
// "memory" folder (layout and format in shared/memory.ts), read and changed through the
// workspace's FileSystem. The agents write the same files from the sidecar, so everything
// is read from disk again when the folder changes.

import { invoke } from '@tauri-apps/api/core'
import { homeDir } from '@tauri-apps/api/path'
import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import { isChatProjectId } from '@shared/chatProject'
import { formatMemory, isMemoryId, MEMORY_LIMITS, parseMemory, type Memory, type MemoryScope, type ProjectInfo } from '@shared/memory'
import { baseName, joinPath, parentOf, relativeTo, samePath } from '../workspace/fs'
import { useSettings } from './settings'
import { useWorkspace } from './workspace'

export interface MemoryEntry extends Memory {
  scope: MemoryScope
  /** The folder it's in, and its file. */
  dir: string
  path: string
}

/** One folder under memory/projects. `info` is null if its project.json can't be read. */
interface ProjectFolder {
  dir: string
  info: ProjectInfo | null
  entries: MemoryEntry[]
  /** Whether the project's own folder is still there; null if that can't be told. */
  exists: boolean | null
}

export interface MemoryGroup {
  key: string
  kind: 'global' | 'open' | 'other'
  label: string
  /** The project's folder on this computer; '' for global, or if it isn't known. */
  projectPath: string
  /** The memory folder; null while the open project has none yet. */
  dir: string | null
  missing: boolean
  entries: MemoryEntry[]
}

export interface MemoryChanges {
  title: string
  description: string
  body: string
}

const newestFirst = (a: MemoryEntry, b: MemoryEntry) => b.updated.localeCompare(a.updated) || a.title.localeCompare(b.title)

/** The id of a file name that holds a memory; null for anything else (temp files, project.json). */
function idOf(name: string): string | null {
  if (!name.endsWith('.md')) return null
  const id = name.slice(0, -3)
  return isMemoryId(id) ? id : null
}

export const useMemory = defineStore('memory', () => {
  const settings = useSettings()
  const ws = useWorkspace()

  /** Replaceable in tests. */
  const system = {
    /** macOS ignores case in paths, which `samePath` can't tell from the path itself. */
    ignoreCase: typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgent),
    homeDir: (): Promise<string | null> => homeDir().catch(() => null),
    // The fs plugin only looks inside folders that have been opened, so this asks Rust.
    folderExists: (path: string): Promise<boolean | null> => invoke<boolean>('folder_exists', { path }).catch(() => null),
  }

  const configDir = computed(() => (settings.file ? parentOf(settings.file) : null))
  const memoryDir = computed(() => (configDir.value ? joinPath(configDir.value, 'memory') : null))

  const global = shallowRef<MemoryEntry[]>([])
  const projects = shallowRef<ProjectFolder[]>([])
  const loaded = ref(false)

  /** The memory a chat line asked to see; the Settings section clears it once it's there. */
  const focus = ref<{ id: string; scope: MemoryScope } | null>(null)
  const focusOn = (id: string, scope: MemoryScope) => (focus.value = { id, scope })

  const sameProject = (a: string, b: string) => samePath(a, b) || (system.ignoreCase && samePath(a.toLowerCase(), b.toLowerCase()))
  const home = ref<string | null>(null)
  /** The open folder, as far as memory goes: the home folder isn't a project (as the sidecar has it). */
  const project = computed(() => (ws.root && !(home.value && sameProject(ws.root, home.value)) ? ws.root : null))
  const isOpenProject = (p: ProjectFolder) => !!project.value && !!p.info && sameProject(p.info.path, project.value)

  const groups = computed<MemoryGroup[]>(() => {
    const dir = memoryDir.value
    const list: MemoryGroup[] = [
      { key: 'global', kind: 'global', label: 'Global', projectPath: '', dir: dir && joinPath(dir, 'global'), missing: false, entries: global.value },
    ]
    if (project.value) {
      const mine = projects.value.filter(isOpenProject)
      list.push({
        key: 'open',
        kind: 'open',
        label: `This project: ${baseName(project.value)}`,
        projectPath: project.value,
        dir: mine[0]?.dir ?? null,
        missing: false,
        entries: mine.flatMap((p) => p.entries).sort(newestFirst),
      })
    }
    for (const p of projects.value) {
      if (isOpenProject(p) || !p.entries.length) continue
      list.push({
        key: p.dir,
        kind: 'other',
        label: p.info?.name || baseName(p.dir),
        projectPath: p.info?.path ?? '',
        dir: p.dir,
        missing: p.exists === false,
        entries: p.entries,
      })
    }
    return list
  })

  /** A folder's entries, or nothing if it isn't there. */
  async function list(dir: string) {
    return ws.fs.readDir(dir).catch(() => [])
  }

  async function readEntries(dir: string, scope: MemoryScope): Promise<MemoryEntry[]> {
    const found = await Promise.all(
      (await list(dir)).map(async (file) => {
        const id = file.isDir ? null : idOf(file.name)
        if (!id) return null
        const text = await ws.fs.readText(file.path).catch(() => null)
        const memory = text === null ? null : parseMemory(id, text)
        return memory && { ...memory, scope, dir, path: file.path }
      }),
    )
    return found.filter((e): e is MemoryEntry => !!e).sort(newestFirst)
  }

  async function readProject(dir: string): Promise<ProjectFolder> {
    let info: ProjectInfo | null = null
    try {
      const value = JSON.parse(await ws.fs.readText(joinPath(dir, 'project.json'))) as Partial<ProjectInfo> | null
      if (typeof value?.path === 'string' && value.path) info = { path: value.path, name: typeof value.name === 'string' ? value.name : baseName(value.path) }
    } catch {
      // Missing or damaged: its memories are still listed, under the folder's own name.
    }
    const entries = await readEntries(dir, 'project')
    const exists = info && entries.length ? await system.folderExists(info.path) : null
    return { dir, info, entries, exists }
  }

  let generation = 0
  async function refresh() {
    const dir = memoryDir.value
    if (!dir) return
    const mine = ++generation
    const projectsDir = joinPath(dir, 'projects')
    const nextGlobal = await readEntries(joinPath(dir, 'global'), 'global')
    const folders = (await list(projectsDir)).filter((e) => e.isDir)
    const nextProjects = await Promise.all(folders.map((f) => readProject(f.path)))
    if (mine !== generation) return // a newer read is under way
    global.value = nextGlobal
    projects.value = nextProjects.sort((a, b) => (a.info?.name ?? '').localeCompare(b.info?.name ?? ''))
    loaded.value = true
  }

  let watching: string | null = null
  /** The section was opened: read the files, and from now on follow changes to them. */
  async function open() {
    const config = configDir.value
    const dir = memoryDir.value
    if (!config || !dir) return
    home.value ??= await system.homeDir()
    if (watching !== config) {
      watching = config
      // The config folder, not the memory folder, which isn't there until something is saved.
      await ws.fs
        .watch(config, (paths) => {
          if (paths.some((p) => samePath(p, dir) || relativeTo(dir, p) !== p)) void refresh()
        })
        .catch(() => (watching = null))
    }
    await refresh()
  }

  /**
   * Save the user's edit of `entry` (as it was when they started). Only the three edited
   * fields and `updated` change; refused if the file has changed meanwhile.
   */
  async function save(entry: MemoryEntry, changes: MemoryChanges) {
    if (!isMemoryId(entry.id)) throw new Error(`not a memory: ${entry.id}`)
    const title = changes.title.replace(/\s+/g, ' ').trim()
    const description = changes.description.replace(/\s+/g, ' ').trim()
    const body = changes.body.replace(/\r\n/g, '\n').trim()
    if (!title) throw new Error('A memory needs a title.')
    for (const [name, value] of Object.entries({ title, description, body })) {
      const limit = MEMORY_LIMITS[name as 'title' | 'description' | 'body']
      if (value.length > limit) throw new Error(`The ${name === 'body' ? 'text' : name} can be ${limit} characters at most.`)
    }
    const current = parseMemory(entry.id, await ws.fs.readText(entry.path))
    if (!current || current.updated !== entry.updated || current.body !== entry.body || current.title !== entry.title || current.description !== entry.description) {
      await refresh()
      throw new Error('This memory has changed since you started editing. Copy your text, cancel and edit it again.')
    }
    await ws.fs.writeText(entry.path, formatMemory({ ...current, title, description, body, updated: new Date().toISOString() }))
    await refresh()
  }

  async function remove(entry: MemoryEntry) {
    if (!isMemoryId(entry.id)) throw new Error(`not a memory: ${entry.id}`)
    await ws.fs.remove(entry.path)
    await refresh()
  }

  /** `id`, or `id-2`, `id-3`… until it's a name that isn't taken. */
  function freeId(id: string, taken: Set<string>) {
    let next = id
    for (let n = 2; taken.has(`${next}.md`); n++) next = `${id.slice(0, 59 - String(n).length)}-${n}`
    return next
  }

  // ---- A chat project's memories (memory/chat-projects/<id>/), for its overview ----
  // Settings, Memory lists only global and folder memories; these are shown with their project.

  /** The folder of a chat project's memories; null without a config folder or for an id that isn't one. */
  function chatProjectMemoryDir(projectId: string): string | null {
    const dir = memoryDir.value
    return dir && isChatProjectId(projectId) ? joinPath(joinPath(dir, 'chat-projects'), projectId) : null
  }

  /** A chat project's memories, newest first; none if it has none or the id isn't one. */
  async function listChatProjectMemories(projectId: string): Promise<MemoryEntry[]> {
    const dir = chatProjectMemoryDir(projectId)
    return dir ? readEntries(dir, 'chat-project') : []
  }

  /** One memory of a chat project, or null if it isn't there (or isn't a memory). */
  async function readChatProjectMemory(projectId: string, id: string): Promise<MemoryEntry | null> {
    const dir = chatProjectMemoryDir(projectId)
    if (!dir || !isMemoryId(id)) return null
    const path = joinPath(dir, `${id}.md`)
    const text = await ws.fs.readText(path).catch(() => null)
    const memory = text === null ? null : parseMemory(id, text)
    return memory && { ...memory, scope: 'chat-project', dir, path }
  }

  /** Delete one memory of a chat project. Ids are checked, so nothing outside its folder can be named. */
  async function deleteChatProjectMemory(projectId: string, id: string): Promise<void> {
    const dir = chatProjectMemoryDir(projectId)
    if (!dir) throw new Error(`not a chat project: ${projectId}`)
    if (!isMemoryId(id)) throw new Error(`not a memory: ${id}`)
    await ws.fs.remove(joinPath(dir, `${id}.md`))
  }

  /** Give another project's memories (a renamed or moved folder's) to the open project. */
  async function moveToOpenProject(from: string) {
    const root = project.value
    if (!root) throw new Error('Open a folder first.')
    await refresh()
    const source = projects.value.find((p) => p.dir === from)
    if (!source || isOpenProject(source)) return
    const target = projects.value.find(isOpenProject)
    if (!target) {
      // Nothing saved for this project yet: the folder can simply be pointed at it.
      const info: ProjectInfo = { path: root, name: baseName(root) }
      await ws.fs.writeText(joinPath(from, 'project.json'), JSON.stringify(info, null, 2) + '\n')
      return refresh()
    }
    // Damaged files go along too, unchanged.
    const files = (await list(from)).filter((e) => !e.isDir && idOf(e.name))
    const taken = new Set((await list(target.dir)).map((e) => e.name))
    if (target.entries.length + files.length > MEMORY_LIMITS.perScope)
      throw new Error(`A project can have ${MEMORY_LIMITS.perScope} memories at most. Delete some first.`)
    try {
      for (const file of files) {
        const id = freeId(idOf(file.name)!, taken)
        taken.add(`${id}.md`)
        // Written before the old one goes, so a failure leaves a copy rather than nothing.
        await ws.fs.writeText(joinPath(target.dir, `${id}.md`), await ws.fs.readText(file.path))
        await ws.fs.remove(file.path)
      }
      // Tidy up, but only a folder with nothing else in it.
      if ((await list(from)).every((e) => e.name === 'project.json')) {
        await ws.fs.remove(joinPath(from, 'project.json')).catch(() => {})
        await ws.fs.remove(from).catch(() => {})
      }
    } finally {
      await refresh()
    }
  }

  return {
    system,
    configDir,
    memoryDir,
    project,
    groups,
    loaded,
    focus,
    focusOn,
    open,
    refresh,
    save,
    remove,
    moveToOpenProject,
    chatProjectMemoryDir,
    listChatProjectMemories,
    readChatProjectMemory,
    deleteChatProjectMemory,
  }
})
