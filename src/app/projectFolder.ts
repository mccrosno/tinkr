// The files of a chat project's own folder: giving the window access to it, listing it, and
// writing into it without ever replacing a file. What the folder is for: chat/projects.ts.

import { invoke } from '@tauri-apps/api/core'
import { homeDir } from '@tauri-apps/api/path'
import { mkdir, readDir, stat, writeFile } from '@tauri-apps/plugin-fs'
import { GALLERY_FOLDER, isProjectMedia } from '@shared/projectFolder'
import { freeName } from '../chat/projects'
import { joinPath } from '../workspace/fs'

export const userHome = (): Promise<string | null> => homeDir().catch(() => null)

/** Let the window read and write the folder; with `create`, make it first. */
export const grantFolder = (path: string, create = false) => invoke('allow_folder', { path, create }) as Promise<void>

export interface FolderFile {
  /** From the project folder, with forward slashes: "notes.md" or "gallery/map.png". */
  name: string
  path: string
  modified: number
  size: number
}

/** The most files of one kind that are listed. */
const MOST = 500

/**
 * The folder's documents (files at the top) and media (at the top and one folder down),
 * newest first. Dot-files are left out, and so is anything that can't be read.
 */
export async function listFolder(home: string): Promise<{ documents: FolderFile[]; media: FolderFile[] }> {
  const documents: FolderFile[] = []
  const media: FolderFile[] = []
  const add = async (list: FolderFile[], dir: string, name: string, prefix: string) => {
    if (list.length >= MOST) return
    const path = joinPath(dir, name)
    const info = await stat(path).catch(() => null)
    if (info?.isFile) list.push({ name: prefix + name, path, modified: info.mtime ? new Date(info.mtime).getTime() : 0, size: info.size })
  }
  for (const entry of await readDir(home).catch(() => [])) {
    if (entry.name.startsWith('.') || entry.isSymlink) continue
    if (!entry.isDirectory) {
      await add(isProjectMedia(entry.name) ? media : documents, home, entry.name, '')
      continue
    }
    const sub = joinPath(home, entry.name)
    for (const inner of await readDir(sub).catch(() => [])) {
      if (!inner.name.startsWith('.') && inner.isFile && isProjectMedia(inner.name)) await add(media, sub, inner.name, `${entry.name}/`)
    }
  }
  const newest = (a: FolderFile, b: FolderFile) => b.modified - a.modified || a.name.localeCompare(b.name)
  return { documents: documents.sort(newest), media: media.sort(newest) }
}

/**
 * Write a file into the project folder: media into its gallery, the rest at the top. A name
 * that is taken gets a number. Returns the name it got, from the project folder.
 */
export async function writeIntoFolder(home: string, wanted: string, bytes: Uint8Array): Promise<string> {
  const inGallery = isProjectMedia(wanted)
  const dir = inGallery ? joinPath(home, GALLERY_FOLDER) : home
  await mkdir(dir, { recursive: true })
  const taken = (await readDir(dir)).map((e) => e.name)
  const name = freeName(taken, wanted)
  // `createNew` fails instead of replacing, should something appear in between.
  await writeFile(joinPath(dir, name), bytes, { createNew: true })
  return inGallery ? `${GALLERY_FOLDER}/${name}` : name
}
