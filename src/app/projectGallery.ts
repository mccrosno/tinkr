// What a project's gallery shows: what was shown in its chats (the artifact files the sidecar
// keeps, one per chat: sidecar/src/artifactStore.ts) and the files the user added.

import { readFile, readTextFile } from '@tauri-apps/plugin-fs'
import type { Artifact } from '@shared/protocol'
import { joinPath } from '../workspace/fs'
import { configDir } from './configFolder'
import { projectFilesDir } from './chatProjects'

export type Shown = Exclude<Artifact, { kind: 'memory' }>

export interface GalleryItem {
  key: string
  title: string
  kind: 'image' | 'html' | 'audio' | 'video' | 'file'
  /** The chat that showed it; absent for a file the user added. */
  chat?: string
  artifact?: Shown
  /** An added file's name. */
  file?: string
}

const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }
const extensionOf = (name: string) => name.slice(name.lastIndexOf('.') + 1).toLowerCase()

export function base64Of(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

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
  const mediaType = TYPES[extensionOf(name)]
  if (!dir || !mediaType) return item
  try {
    const data = base64Of(await readFile(joinPath(dir, name)))
    return { ...item, kind: 'image', artifact: { id: item.key, kind: 'image', title: name, mediaType, data } }
  } catch {
    return item
  }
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
