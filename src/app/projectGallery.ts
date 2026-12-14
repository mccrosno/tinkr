// What a project's overview lists: its documents, and its gallery of pictures, pages, sound
// and video. Both come from the project folder (or the files added to it before it had one).
// Nothing a chat showed is here unless someone put it there.

import { host } from '../host'
import { isProjectMedia } from '@shared/projectFolder'
import { base64Of, needsBytes, previewOf, type FileView, type Shown } from '../chat/filePreview'
import { joinPath } from '../workspace/fs'
import { projectFilesDir } from './chatProjects'
import { grantFolder, listFolder, type FolderFile } from './projectFolder'

export type { Shown }

export interface ProjectFile {
  /** What `chatProjects.removeFile` takes. */
  name: string
  path: string
  modified: number
  size: number
  /** In the project folder (it can be edited there), not the config folder. */
  inFolder: boolean
}

export interface GalleryItem extends ProjectFile {
  title: string
  kind: 'image' | 'html' | 'audio' | 'video' | 'file'
  artifact?: Shown
  /** For one that couldn't be previewed (too big): how to open it. */
  view?: FileView
}

export { base64Of }

export const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))

/** The most of one file that is read to draw it. */
const PREVIEW_BYTES = 20 * 1024 * 1024

async function item(file: ProjectFile): Promise<GalleryItem> {
  const title = file.name.slice(file.name.lastIndexOf('/') + 1)
  const base: GalleryItem = { ...file, title, kind: 'file' }
  const bytes = file.size <= PREVIEW_BYTES && needsBytes(title) ? await host.fs.readFile({ path: file.path }).catch(() => null) : null
  const preview = previewOf(title, file.path, bytes)
  // The name alone isn't unique across folders.
  if (preview.kind === 'text' || preview.kind === 'file') return { ...base, view: { ...preview, id: `file:${file.name}` } }
  return { ...base, kind: preview.kind, artifact: { ...preview, id: `file:${file.name}` } }
}

/** The files added to a project that are still in the config folder, newest first. */
async function added(id: string, names: readonly string[]): Promise<ProjectFile[]> {
  const dir = projectFilesDir(id)
  if (!dir) return []
  return Promise.all(
    [...names].reverse().map(async (name) => {
      const path = joinPath(dir, name)
      const info = await host.fs.stat({ path }).catch(() => null)
      return { name, path, inFolder: false, size: info?.size ?? 0, modified: info?.mtime ? new Date(info.mtime).getTime() : 0 }
    }),
  )
}

/**
 * The project's documents, and the first `most` of its gallery (only those are read, so
 * pictures that wouldn't be drawn aren't held in memory); `more` says there were others.
 */
export async function loadProjectFiles(project: { id: string; files: string[]; home: string }, most: number) {
  const old = await added(project.id, project.files)
  let documents: ProjectFile[] = []
  let media: ProjectFile[] = []
  if (project.home) {
    // A folder that has gone, or can't be opened, is simply empty.
    const found = await grantFolder(project.home).then(() => listFolder(project.home), () => null)
    const mine = (f: FolderFile): ProjectFile => ({ ...f, inFolder: true })
    documents = found?.documents.map(mine) ?? []
    media = found?.media.map(mine) ?? []
  }
  documents = [...documents, ...old.filter((f) => !isProjectMedia(f.name))]
  media = [...media, ...old.filter((f) => isProjectMedia(f.name))]
  const gallery = await Promise.all(media.slice(0, most).map(item))
  return { documents, gallery, more: media.length > most }
}

/** A document as the viewer draws it, for one that isn't opened in the editor. */
export async function documentView(file: ProjectFile): Promise<FileView | null> {
  const found = await item(file)
  return found.view ?? null
}
