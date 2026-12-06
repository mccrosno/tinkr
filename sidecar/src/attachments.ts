// Attachments: turn a message and its files into the content blocks Claude receives.
// Images and PDFs are sent as they are; text files become plain-text documents, so
// Claude sees the file name as the document's title.

import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Attachment } from '../../shared/protocol'

export type ImageType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'
export const IMAGE_TYPES = new Set<string>(['image/png', 'image/jpeg', 'image/gif', 'image/webp'] satisfies ImageType[])
const isImage = (t: string): t is ImageType => IMAGE_TYPES.has(t)

/** Content blocks of a user message (the Messages API shape). */
export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: ImageType; data: string } }
  | {
      type: 'document'
      title: string
      source: { type: 'base64'; media_type: 'application/pdf'; data: string } | { type: 'text'; media_type: 'text/plain'; data: string }
    }

/** Any other file: Claude is told where it is on disk, and isn't sent the bytes. */
export const FILE_TYPE = 'application/octet-stream'

/** Where those files are kept: a folder in the system's temp folder. */
export const attachmentsDir = () => join(tmpdir(), 'tinkr-attachments')

/** A file name that stays inside its own folder, whatever the file was called. */
export function safeName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? ''
  const clean = base
    .replace(/[<>:"|?*\u0000-\u001f]/g, '_')
    .replace(/^\.+/, '_')
    .slice(0, 120)
    .trim()
  // Windows takes CON.txt, NUL and the like for devices, not files; and drops a trailing dot or space.
  const named = clean.replace(/[. ]+$/, '')
  if (!named) return 'file'
  return /^(con|prn|aux|nul|comd|lptd)(..*)?$/i.test(named) ? `_${named}` : named
}

const WEEK = 7 * 24 * 60 * 60 * 1000

/** Folders of earlier files go after a week, which is long enough for any chat to be done with them. */
function sweep(root: string, now = Date.now()) {
  try {
    for (const dir of readdirSync(root)) {
      const at = join(root, dir)
      if (now - statSync(at).mtimeMs > WEEK) rmSync(at, { recursive: true, force: true })
    }
  } catch {
    // no folder yet, or one that can't be cleared: neither stops a message
  }
}

/** Write a file's bytes to a folder of its own and return the path. */
export function saveAttachment(a: Attachment, root = attachmentsDir()): string {
  sweep(root)
  const dir = join(root, randomUUID())
  mkdirSync(dir, { recursive: true })
  const path = join(dir, safeName(a.name))
  writeFileSync(path, Buffer.from(a.data, 'base64'))
  return path
}

/** The line that tells Claude where a saved file is (`savedFileOf` reads it back for history). */
export const savedFileLine = (name: string, path: string) => `[Attached file "${safeName(name)}", saved at ${path}]`

/** The name and path in such a line, or null if the text isn't one. */
export function savedFileOf(text: string): { name: string; path: string } | null {
  const m = /^\[Attached file "(.+)", saved at (.+)\]$/.exec(text.trim())
  return m ? { name: m[1], path: m[2] } : null
}

/** One attachment as a content block. Throws on a type Tinkr doesn't send (the UI filters these). */
export function attachmentBlock(a: Attachment, save: (a: Attachment) => string = saveAttachment): ContentBlock {
  if (a.mediaType === FILE_TYPE) return { type: 'text', text: savedFileLine(a.name, save(a)) }
  if (isImage(a.mediaType)) return { type: 'image', source: { type: 'base64', media_type: a.mediaType, data: a.data } }
  if (a.mediaType === 'application/pdf') return { type: 'document', title: a.name, source: { type: 'base64', media_type: 'application/pdf', data: a.data } }
  if (a.mediaType === 'text/plain') {
    // The webview sends every file as base64; text documents carry the text itself.
    const text = Buffer.from(a.data, 'base64').toString('utf8')
    return { type: 'document', title: a.name, source: { type: 'text', media_type: 'text/plain', data: text } }
  }
  throw new Error(`can't attach ${a.name}: unsupported type ${a.mediaType}`)
}

/**
 * The whole message. Attachments come first: Claude does best with images and
 * documents placed before the question about them.
 */
export function messageContent(text: string, attachments: Attachment[], save?: (a: Attachment) => string): ContentBlock[] {
  const blocks = attachments.map((a) => attachmentBlock(a, save))
  if (text) blocks.push({ type: 'text', text })
  return blocks
}
