// Files attached to a message (pasted, dropped, or picked). They're read here in the
// webview as browser File objects, so Tinkr needs no extra file-system permissions,
// and sent to the sidecar as base64 (see `Attachment` in shared/protocol.ts).

import type { Attachment } from '../agent/types'
import { needsShrinking, pictureSize } from './pictureSize'
import { shrinkPicture, type ShrunkPicture } from './pictureShrink'

const MB = 1024 * 1024

/**
 * What Claude Code passes on. A picture has no limit of its own: one bigger than Claude takes
 * is shrunk to fit (`pictureSize.ts`), as Claude Code does.
 */
export const LIMITS = {
  /**
   * Pictures and PDFs together, as base64. The API would take 128 MB, but Claude Code (2.1.337)
   * sends at most 24 MB of them in one request and silently leaves out the oldest beyond that
   * (its "media byte cap"; measured: an 18.4 MB PDF was left out, 16.2 MB went). So the files
   * of one message stay within it; in a long chat, earlier ones drop out.
   */
  media: 24 * MB,
  /** One PDF: as much as fits in `media` (18 MB). Claude also reads at most 600 pages a request. */
  pdf: 18 * MB,
  /** About 1M tokens, the most any Claude model holds. Claude Code saves a longer text to a file Claude reads in parts. */
  text: 4 * MB,
  /** Any other file is saved to disk for Claude to read with its tools, not sent in the message. */
  file: 20 * MB,
}

/** Is this attachment a picture or a PDF (counted in `LIMITS.media`), not text? */
export const isMedia = (a: { mediaType: string }) => a.mediaType !== 'text/plain' && a.mediaType !== FILE_TYPE

/** The type of a file Tinkr can't give Claude as a picture, PDF or text: the sidecar saves it and says where. */
export const FILE_TYPE = 'application/octet-stream'

/** Base64 of the pictures and PDFs among these attachments. */
export const mediaBase64 = (files: readonly { mediaType: string; data: string }[]) => files.reduce((n, a) => n + (isMedia(a) ? a.data.length : 0), 0)

export const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const IMAGE_BY_EXTENSION: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

/** An attachment waiting in the composer. */
export interface DraftAttachment extends Attachment {
  id: number
  /** Size in bytes (of what is sent, not the base64). */
  size: number
  /** Said beside the name, e.g. that a picture was shrunk. */
  note?: string
}

export type AttachmentKind = 'image' | 'pdf' | 'text'

/** Which kind of file this is, judging by its name and type (text needs a look inside too). */
export function kindOf(name: string, type: string): AttachmentKind | 'maybeText' {
  const ext = name.toLowerCase().split('.').pop() ?? ''
  if (IMAGE_TYPES.has(type) || IMAGE_BY_EXTENSION[ext]) return 'image'
  if (type === 'application/pdf' || ext === 'pdf') return 'pdf'
  return 'maybeText' // decided by reading it: valid UTF-8 without NUL bytes
}

/** The file's bytes as text, or null if it isn't text (not UTF-8, or has NUL bytes). */
export function asText(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return text.includes('\u0000') ? null : text
  } catch {
    return null
  }
}

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < MB) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / MB).toFixed(1)} MB`
}

/** Base64 of some bytes, in chunks (a single String.fromCharCode call overflows on big files). */
export function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

let nextId = 1

/**
 * Read a file into an attachment. Throws an Error with a message for the user when the
 * file can't be attached (wrong kind, too big). A picture too big for Claude is shrunk to
 * what Claude sees; `shrink` is replaceable for tests, which have no canvas.
 */
export async function readAttachment(
  file: Blob & { name?: string },
  shrink: (file: Blob, mediaType: string) => Promise<ShrunkPicture> = shrinkPicture,
): Promise<DraftAttachment> {
  // Pasted screenshots arrive without a useful name ("image.png" at best).
  const name = file.name || `pasted.${file.type.split('/')[1] ?? 'bin'}`
  const kind = kindOf(name, file.type)
  if (kind === 'pdf' && file.size > LIMITS.pdf) throw new Error(`${name} is ${formatSize(file.size)}; Claude Code sends PDFs of up to ${formatSize(LIMITS.pdf)}.`)
  if (kind === 'maybeText' && file.size > LIMITS.text) throw new Error(`${name} is ${formatSize(file.size)}; Tinkr attaches text of up to ${formatSize(LIMITS.text)}, about as much as Claude can hold.`)
  const bytes = new Uint8Array(await file.arrayBuffer())

  let mediaType: string
  if (kind === 'image') {
    mediaType = IMAGE_TYPES.has(file.type) ? file.type : IMAGE_BY_EXTENSION[name.toLowerCase().split('.').pop() ?? '']
    const size = pictureSize(bytes)
    if (needsShrinking(size, bytes.length)) {
      const shrunk = await shrink(file, mediaType).catch((e: unknown) => {
        throw new Error(`${name} ${e instanceof Error ? e.message : String(e)}`)
      })
      const { size: to, from } = shrunk
      const was = `was ${formatSize(file.size)}`
      return {
        id: nextId++,
        name,
        mediaType: shrunk.mediaType,
        size: shrunk.bytes.length,
        data: toBase64(shrunk.bytes),
        note:
          to.width !== from.width || to.height !== from.height
            ? `shrunk from ${from.width} × ${from.height} to ${to.width} × ${to.height}, the most Claude sees (${was})`
            : `made smaller to fit what Claude takes (${was})`,
      }
    }
  } else if (kind === 'pdf') {
    mediaType = 'application/pdf'
  } else {
    if (asText(bytes) === null) {
      if (file.size > LIMITS.file) throw new Error(`${name} is ${formatSize(file.size)}; Tinkr attaches other files of up to ${formatSize(LIMITS.file)}.`)
      return { id: nextId++, name, mediaType: FILE_TYPE, size: file.size, data: toBase64(bytes), note: 'saved to a folder for Claude to open' }
    }
    mediaType = 'text/plain'
  }
  return { id: nextId++, name, mediaType, size: file.size, data: toBase64(bytes) }
}

export const isImage = (mediaType: string) => IMAGE_TYPES.has(mediaType)

/** A data: URL for showing an image attachment. */
export const imageUrl = (a: { mediaType: string; data?: string }) => (a.data ? `data:${a.mediaType};base64,${a.data}` : '')
