// A plugin's own data folder (`api.data`) and the save dialog (`api.files.save`).
//
// Data lives in <config folder>/plugin-data/<plugin>/, apart from the plugin's code, so
// saving doesn't reload the plugin and removing or updating it leaves the user's work.

import { host } from '../host'
import { joinPath, parentOf, relativeTo, type FileSystem } from '../workspace/fs'
import type { FileDialogStart, OpenFileOptions, Disposable, PickedFile, PluginDataApi, SaveFileOptions } from './api'

export const DATA_LIMITS = { fileBytes: 20 * 1024 * 1024, pathChars: 200, depth: 8 }

let configRoot: string | null = null
/** Said once the config folder is open (see app/configFolder.ts). */
export const setPluginConfigRoot = (dir: string | null) => (configRoot = dir)

type Filters = { name: string; extensions: string[] }[]
type PickPath = (options: { defaultPath?: string; filters?: Filters }) => Promise<string | null>
let pickPath: PickPath = (options) => host.dialog.save(options)
/** Tests have no dialogs. */
export const setSavePicker = (picker: PickPath) => (pickPath = picker)

type PickOpen = (options: { defaultPath?: string; filters?: Filters; title?: string; multiple: boolean }) => Promise<string[]>
let pickOpen: PickOpen = async (options) => {
  const picked = await host.dialog.open(options)
  return picked === null ? [] : Array.isArray(picked) ? picked : [picked]
}
export const setOpenPicker = (picker: PickOpen) => (pickOpen = picker)

// Plain names only: nothing that climbs out, names a drive or stream, or starts with a
// dot (Tauri's scope skips dot names on Linux and macOS).
const SEGMENT = /^[^.<>:"|?*\\/\x00-\x1f][^<>:"|?*\\/\x00-\x1f]*$/

function segments(path: unknown): string[] {
  if (typeof path !== 'string' || !path || path.length > DATA_LIMITS.pathChars) {
    throw new Error(`a data path is text of at most ${DATA_LIMITS.pathChars} characters`)
  }
  const parts = path.split('/')
  if (parts.length > DATA_LIMITS.depth || !parts.every((p) => SEGMENT.test(p) && !/[. ]$/.test(p))) {
    throw new Error(`${path}: a data path is relative, with "/" between plain names that don't start with "." or end in "." or a space`)
  }
  return parts
}

function checkSize(path: string, bytes: number) {
  if (bytes > DATA_LIMITS.fileBytes) throw new Error(`${path} is ${bytes} bytes; a data file is at most ${DATA_LIMITS.fileBytes}`)
}

/** How the host ties a listener to the plugin, so it ends when the plugin does. */
type FollowData = (listener: (paths: string[]) => void, start: (tell: (paths: string[]) => void) => () => void) => Disposable

export function createDataApi(plugin: string, fs: FileSystem, follow: FollowData): PluginDataApi {
  const root = () => {
    if (!configRoot) throw new Error("Tinkr's config folder isn't open yet")
    return joinPath(joinPath(configRoot, 'plugin-data'), plugin)
  }
  const full = (path: string) => segments(path).reduce(joinPath, root())

  let writes = 0
  /** Written beside the file and then moved over it, so a crash can't leave half a file. */
  async function replace(path: string, write: (to: string) => Promise<void>) {
    const target = full(path)
    await fs.ensureDir(parentOf(target))
    const temporary = `${target}.${Date.now().toString(36)}-${++writes}.tmp`
    await write(temporary)
    try {
      await fs.rename(temporary, target)
    } catch (e) {
      await fs.remove(temporary).catch(() => {})
      throw e
    }
  }

  /** Calls `tell` with the changed paths inside the data folder, until the returned function runs. */
  function watchData(tell: (paths: string[]) => void) {
    let stopped = false
    let unwatch: (() => void) | undefined
    const base = root()
    const inside = base.replace(/\\/g, '/') + '/'
    fs.ensureDir(base)
      .then(() =>
        fs.watch(base, (paths) => {
          if (stopped) return
          const changed = paths
            .map((p) => p.replace(/\\/g, '/'))
            .filter((p) => p.startsWith(inside) && !p.endsWith('.tmp'))
            .map((p) => p.slice(inside.length))
          if (changed.length) tell([...new Set(changed)])
        }),
      )
      .then((off) => (stopped ? off() : (unwatch = off)))
      .catch((e) => console.warn(`Couldn't watch the data folder of ${plugin}:`, e))
    return () => {
      stopped = true
      unwatch?.()
    }
  }

  return {
    onDidChange: (listener) => follow(listener, watchData),
    readText: async (path) => fs.readText(full(path)),
    readBytes: async (path) => fs.readBytes(full(path)),
    async writeText(path, text) {
      checkSize(path, new TextEncoder().encode(text).length)
      await replace(path, (to) => fs.writeText(to, text))
    },
    async writeBytes(path, bytes) {
      checkSize(path, bytes.length)
      await replace(path, (to) => fs.writeBytes(to, bytes))
    },
    async list(path) {
      const dir = path ? full(path) : root()
      if (!path) await fs.ensureDir(dir)
      return (await fs.readDir(dir)).filter((e) => !e.name.endsWith('.tmp')).map((e) => ({ name: e.name, isDir: e.isDir }))
    },
    remove: async (path) => fs.remove(full(path)),
  }
}

/** The folder a dialog opens in, as a path, or undefined to leave it to the system. */
async function startFolder(plugin: string, fs: FileSystem, startIn: FileDialogStart | undefined): Promise<string | undefined> {
  if (startIn === undefined) return undefined
  if (typeof startIn === 'string') {
    if (!startIn || startIn.length > 1000) throw new Error('startIn: a folder path is text of at most 1000 characters')
    return startIn
  }
  if (!startIn || typeof startIn.data !== 'string') throw new Error('startIn: give a folder path, or { data: "folder inside the plugin data folder" }')
  if (!configRoot) throw new Error("Tinkr's config folder isn't open yet")
  const base = joinPath(joinPath(configRoot, 'plugin-data'), plugin)
  const dir = startIn.data ? segments(startIn.data).reduce(joinPath, base) : base
  await fs.ensureDir(dir).catch(() => {})
  return dir
}

/** Ask the user to pick files. An empty list if they cancel. */
export async function openFiles(plugin: string, fs: FileSystem, options: OpenFileOptions = {}): Promise<PickedFile[]> {
  const { multiple, filters, title, startIn } = options
  const defaultPath = await startFolder(plugin, fs, startIn)
  const paths = await pickOpen({
    multiple: !!multiple,
    ...(defaultPath ? { defaultPath } : {}),
    ...(filters ? { filters } : {}),
    ...(typeof title === 'string' ? { title: title.slice(0, 120) } : {}),
  })
  return paths.map((path) => ({
    name: path.split(/[\\/]/).pop() ?? path,
    path,
    readText: () => fs.readText(path),
    readBytes: () => fs.readBytes(path),
  }))
}

/** Ask the user where to save, and save there. Null if they cancel. */
export async function saveFileAs(fs: FileSystem, options: SaveFileOptions, plugin = ''): Promise<string | null> {
  const { name, data, filters, startIn } = options
  if (typeof data !== 'string' && !(data instanceof Uint8Array)) throw new Error('files.save: data must be text or a Uint8Array')
  // The name has no folders; where the dialog opens is `startIn`, and the user still picks.
  const suggested = typeof name === 'string' ? name.split(/[\\/]/).pop()!.slice(0, 120) : undefined
  const folder = await startFolder(plugin, fs, startIn)
  const defaultPath = folder ? (suggested ? joinPath(folder, suggested) : folder) : suggested
  const path = await pickPath({ ...(defaultPath ? { defaultPath } : {}), ...(filters ? { filters } : {}) })
  if (!path) return null
  // Tinkr's own folder holds approvals and plugin code.
  if (configRoot && relativeTo(configRoot, path) !== path) throw new Error("files.save: that's inside Tinkr's own folder")
  if (typeof data === 'string') await fs.writeText(path, data)
  else await fs.writeBytes(path, data)
  return path
}
