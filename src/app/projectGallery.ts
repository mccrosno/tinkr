// What a project's gallery shows: what was shown in its chats (the artifact files the sidecar
// keeps, one per chat: sidecar/src/artifactStore.ts) and the files the user added.

import { readFile, readTextFile } from '@tauri-apps/plugin-fs'
import type { Artifact } from '@shared/protocol'
import { base64Of, needsBytes, previewOf, type FileView, type Shown } from '../chat/filePreview'
import { joinPath } from '../workspace/fs'
import { configDir } from './configFolder'
import { projectFilesDir } from './chatProjects'

export type { Shown }

export interface GalleryItem {
  key: string
  title: string
  kind: 'image' | 'html' | 'audio' | 'video' | 'file'
  /** The chat that showed it; absent for a file the user added. */
  chat?: string
  artifact?: Shown
  /** An added file's name. */
  file?: string
  /** An added file that isn't a picture, sound, video or page: its text, or how to open it. */
  view?: FileView
}

export { base64Of }

export const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))

/** What one chat showed, newest first. A missing or unreadable file is nothing. */
async function ofChat(sessionId: string): Promise<GalleryItem[]> {
  const dir = configDir()
  if (!dir || !/^[A-Za-z0-9_-]{1,100}$/.test(sessionId)) return []
  try {
    const saved: unknown = JSON.parse(await readTextFile(joinPath(joinPath(dir, 'artifacts'), `${sessionId}.json`)))
    if (!Array.isArray(saved)) return []
    return saved.reverse().flatMap((entry): GalleryItem[] => {
      const a = (entry as { artifact?: Artifact } | null)?.artifact
      if (!a || typeof a.id !== 'string' || a.kind === 'memory' || !['image', 'html', 'audio', 'video'].includes(a.kind)) return []
      return [{ key: `${sessionId}:${a.id}`, title: a.title || 'Untitled', kind: a.kind, chat: sessionId, artifact: a }]
    })
  } catch {
    return []
  }
}

async function added(project: string, name: string): Promise<GalleryItem> {
  const item: GalleryItem = { key: `file:${name}`, title: name, kind: 'file', file: name }
  const dir = projectFilesDir(project)
  if (!dir) return item
  const path = joinPath(dir, name)
  const bytes = needsBytes(name) ? await readFile(path).catch(() => null) : null
  const preview = previewOf(name, path, bytes)
  if (preview.kind === 'text' || preview.kind === 'file') return { ...item, view: preview }
  return { ...item, kind: preview.kind, artifact: preview }
}

/**
 * The user's files, then what the chats showed, newest chats first. Stops at `most`, so
 * pictures that wouldn't be drawn aren't held in memory; `more` says there were others.
 */
export async function loadGallery(project: { id: string; files: string[] }, chats: readonly string[], most: number) {
  const items: GalleryItem[] = []
  for (const name of [...project.files].reverse()) {
    if (items.length > most) break
    items.push(await added(project.id, name))
  }
  for (const chat of chats) {
    if (items.length > most) break
    items.push(...(await ofChat(chat)))
  }
  return { items: items.slice(0, most), more: items.length > most }
}
