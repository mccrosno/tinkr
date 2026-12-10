// How a file added to a project is previewed, from its name and bytes. Pictures, sound, video
// and pages become the same cards a chat shows, so the viewer draws them the same way; text
// is shown as text; anything else gets buttons to open it. Pure.

import type { Artifact } from '@shared/protocol'

export type Shown = Exclude<Artifact, { kind: 'memory' }>

/** What the viewer shows that a chat's cards can't be. `path` is where the file is. */
export type FileView =
  | { id: string; kind: 'text'; title: string; text: string; markdown: boolean; cut: boolean; path: string }
  | { id: string; kind: 'file'; title: string; openable: boolean; path: string; /** The project folder it's in. */ folder?: string }

export type Previewable = Shown | FileView

const MEDIA: Record<string, [kind: 'image' | 'audio' | 'video', type: string]> = {
  png: ['image', 'image/png'], jpg: ['image', 'image/jpeg'], jpeg: ['image', 'image/jpeg'], gif: ['image', 'image/gif'],
  webp: ['image', 'image/webp'], svg: ['image', 'image/svg+xml'],
  mp3: ['audio', 'audio/mpeg'], wav: ['audio', 'audio/wav'], m4a: ['audio', 'audio/mp4'], aac: ['audio', 'audio/aac'],
  ogg: ['audio', 'audio/ogg'], flac: ['audio', 'audio/flac'],
  mp4: ['video', 'video/mp4'], webm: ['video', 'video/webm'],
}

/**
 * Types the system may be asked to open: documents only. Nothing that runs (programs,
 * scripts, shortcuts, documents with macros). The app checks again before opening.
 */
export const OPENABLE = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf']

/**
 * Of those, the ones opened from a project folder, where chats can write: not the old
 * formats, which can be written as plain text. The app checks again.
 */
export const OPENABLE_IN_FOLDER = OPENABLE.filter((e) => !['doc', 'xls', 'ppt', 'rtf'].includes(e))

/** The most of a text file that is drawn. */
export const TEXT_SHOWN = 200_000

export const extensionOf = (name: string) => (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '')

export function base64Of(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

/** Whether a file's bytes are needed to preview it: not for what is only ever opened elsewhere. */
export const needsBytes = (name: string) => !OPENABLE.includes(extensionOf(name))

/** The preview of a file. `bytes` is null if it wasn't read or couldn't be. */
export function previewOf(name: string, path: string, bytes: Uint8Array | null): Previewable {
  const id = `file:${name}`
  const ext = extensionOf(name)
  const file: FileView = { id, kind: 'file', title: name, openable: OPENABLE.includes(ext), path }
  if (!bytes) return file

  const media = MEDIA[ext]
  if (media) return { id, kind: media[0], title: name, mediaType: media[1], data: base64Of(bytes) }
  if (ext === 'html' || ext === 'htm') return { id, kind: 'html', title: name, html: new TextDecoder().decode(bytes) }
  if (file.openable) return file

  // Anything else that reads as text is shown: code, notes and data have too many extensions to list.
  // A zero byte, or bytes that aren't UTF-8, mean it isn't text.
  if (bytes.subarray(0, 8000).includes(0)) return file
  const part = bytes.subarray(0, TEXT_SHOWN)
  const cut = part.length < bytes.length
  let text: string
  try {
    // `stream` lets a character split by the cut be left off instead of failing.
    text = new TextDecoder('utf-8', { fatal: true }).decode(part, { stream: cut })
  } catch {
    return file
  }
  return { id, kind: 'text', title: name, text, markdown: ext === 'md' || ext === 'markdown', cut, path }
}
