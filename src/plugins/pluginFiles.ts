// A plugin's own data folder (`api.data`) and the save dialog (`api.files.save`).
//
// Data lives in <config folder>/plugin-data/<plugin>/, apart from the plugin's code, so
// saving doesn't reload the plugin and removing or updating it leaves the user's work.

import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { joinPath, parentOf, relativeTo, type FileSystem } from '../workspace/fs'
import type { PluginDataApi, SaveFileOptions } from './api'

export const DATA_LIMITS = { fileBytes: 20 * 1024 * 1024, pathChars: 200, depth: 8 }

let configRoot: string | null = null
/** Said once the config folder is open (see app/configFolder.ts). */
export const setPluginConfigRoot = (dir: string | null) => (configRoot = dir)

type PickPath = (options: { defaultPath?: string; filters?: { name: string; extensions: string[] }[] }) => Promise<string | null>
let pickPath: PickPath = saveDialog
/** Tests have no dialogs. */
export const setSavePicker = (picker: PickPath) => (pickPath = picker)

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

export function createDataApi(plugin: string, fs: FileSystem): PluginDataApi {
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

  return {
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

/** Ask the user where to save, and save there. Null if they cancel. */
export async function saveFileAs(fs: FileSystem, options: SaveFileOptions): Promise<string | null> {
  const { name, data, filters } = options
  if (typeof data !== 'string' && !(data instanceof Uint8Array)) throw new Error('files.save: data must be text or a Uint8Array')
  // A suggested name only: no folders, so a plugin can't aim the dialog somewhere.
  const suggested = typeof name === 'string' ? name.split(/[\\/]/).pop()!.slice(0, 120) : undefined
  const path = await pickPath({ ...(suggested ? { defaultPath: suggested } : {}), ...(filters ? { filters } : {}) })
  if (!path) return null
  // Tinkr's own folder holds approvals and plugin code.
  if (configRoot && relativeTo(configRoot, path) !== path) throw new Error("files.save: that's inside Tinkr's own folder")
  if (typeof data === 'string') await fs.writeText(path, data)
  else await fs.writeBytes(path, data)
  return path
}
