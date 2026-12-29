// The open project folder and its file tree. Folders load lazily when expanded, and a
// recursive watcher refreshes loaded folders and tells the editor about changed files.

import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { prefs } from '../app/preferences'
import { host as bridge } from '../host'
import { baseName, joinPath, parentOf, samePath, hostFs, type DirEntry, type FileSystem } from '../workspace/fs'
import { nameProblem } from '../workspace/newEntry'
import { flattenTree, isUnwatched, sortEntries, UNWATCHED } from '../workspace/tree'

/** Rust-side config/project commands (src-tauri/src/config.rs). Swappable for tests. */
export interface ProjectHost {
  getConfig(): Promise<{ lastProject: string | null; recentProjects: string[] }>
  openProject(path: string): Promise<string>
  closeProject(): Promise<void>
  pickFolder(): Promise<string | null>
}

export const projectHost: ProjectHost = {
  getConfig: () => bridge.config.get(),
  openProject: (path) => bridge.project.open({ path }),
  closeProject: () => bridge.project.close(),
  async pickFolder() {
    const picked = await bridge.dialog.open({ directory: true, multiple: false, title: 'Open folder' })
    return typeof picked === 'string' ? picked : null
  },
}

export const useWorkspace = defineStore('workspace', () => {
  const fs = shallowRef<FileSystem>(hostFs)
  const host = shallowRef<ProjectHost>(projectHost)
  const root = ref<string | null>(null)
  const recent = ref<string[]>([])
  const children = ref(new Map<string, DirEntry[]>())
  const expanded = ref(new Set<string>())
  const error = ref<string | null>(null)
  /** Listeners for changed file paths (the editor subscribes). */
  const changeListeners = new Set<(paths: string[]) => void>()
  let unwatch: (() => void) | null = null
  /** Goes up each time the watcher is closed. */
  let watchTurn = 0

  const name = computed(() => (root.value ? baseName(root.value) : null))
  const rows = computed(() => (root.value ? flattenTree(root.value, children.value, expanded.value) : []))

  /** Use a different fs/host (tests). */
  function configure(deps: { fs?: FileSystem; host?: ProjectHost }) {
    if (deps.fs) fs.value = deps.fs
    if (deps.host) host.value = deps.host
  }

  /** The names left out of the tree, as set on the File tree page of Settings. */
  const hiddenNames = () =>
    new Set(prefs.filesShowHidden.get() ? [] : prefs.filesHidden.get().split(',').map((n) => n.trim()).filter(Boolean))
  // What counts as hidden changed: read the loaded folders again.
  watch(
    () => [...hiddenNames()].join('/'),
    () => void Promise.all([...children.value.keys()].map((dir) => loadDir(dir))),
  )

  async function loadDir(dir: string) {
    try {
      children.value.set(dir, sortEntries(await fs.value.readDir(dir), hiddenNames()))
    } catch (e) {
      // Deleted or unreadable: drop it from the tree.
      children.value.delete(dir)
      if (root.value && samePath(dir, root.value)) error.value = `Couldn't read ${dir}: ${e}`
    }
  }

  /** Load the recent folders, and reopen the last one unless `shouldReopen` says no. */
  async function init(shouldReopen: () => boolean | Promise<boolean> = () => true) {
    try {
      const config = await host.value.getConfig()
      recent.value = config.recentProjects
      // `!root.value`: don't replace a folder the user opened while this was waiting.
      if (config.lastProject && (await shouldReopen()) && !root.value) await openFolder(config.lastProject)
    } catch (e) {
      error.value = String(e)
    }
  }

  async function openFolder(path: string) {
    error.value = null
    try {
      const opened = await host.value.openProject(path)
      closeWatcher()
      root.value = opened
      children.value = new Map()
      expanded.value = new Set()
      await loadDir(opened)
      recent.value = [opened, ...recent.value.filter((p) => !samePath(p, opened))].slice(0, 10)
      // Starting to watch a big folder takes a while: another may have been opened meanwhile.
      const turn = watchTurn
      const stop = await fs.value.watch(opened, onDiskChange, UNWATCHED).catch((e) => {
        if (turn === watchTurn) error.value = `File watching is off: ${e}`
        return null
      })
      if (turn === watchTurn) unwatch = stop
      else stop?.()
    } catch (e) {
      error.value = String(e)
    }
  }

  async function pickAndOpen() {
    const path = await host.value.pickFolder()
    if (path) await openFolder(path)
  }

  async function closeFolder() {
    closeWatcher()
    root.value = null
    children.value = new Map()
    expanded.value = new Set()
    await host.value.closeProject().catch(() => {})
  }

  function closeWatcher() {
    watchTurn++
    unwatch?.()
    unwatch = null
  }

  async function toggle(dir: string) {
    if (expanded.value.has(dir)) {
      expanded.value.delete(dir)
    } else {
      expanded.value.add(dir)
      // What's in an unwatched folder may have changed since it was last listed.
      if (!children.value.has(dir) || isUnwatched(root.value, joinPath(dir, '_'))) await loadDir(dir)
    }
  }

  /**
   * Make an empty file or a folder in `dir`, a folder of the tree. Returns its path;
   * throws, with something to show the user, rather than overwriting or leaving `dir`.
   */
  async function createEntry(dir: string, name: string, isDir: boolean) {
    const entries = await fs.value.readDir(dir)
    const problem = nameProblem(name, entries.map((e) => e.name), /^[a-zA-Z]:|\\/.test(dir), hiddenNames())
    if (problem) throw new Error(problem)
    const path = joinPath(dir, name)
    await (isDir ? fs.value.createDir(path) : fs.value.createFile(path))
    await loadDir(dir)
    return path
  }

  /** Watcher callback: refresh affected folders that are loaded, then tell listeners. */
  async function onDiskChange(paths: string[]) {
    const dirs = new Set<string>()
    for (const p of paths) {
      for (const dir of [parentOf(p), p]) {
        for (const loaded of children.value.keys()) if (samePath(loaded, dir)) dirs.add(loaded)
      }
    }
    await Promise.all([...dirs].map(loadDir))
    for (const l of changeListeners) l(paths)
  }

  function onFilesChanged(listener: (paths: string[]) => void) {
    changeListeners.add(listener)
    return () => changeListeners.delete(listener)
  }

  return {
    fs, root, recent, children, expanded, error, name, rows,
    configure, init, openFolder, pickAndOpen, closeFolder, toggle, loadDir, createEntry, onDiskChange, onFilesChanged,
  }
})
