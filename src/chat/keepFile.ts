// What something shown in a chat is called and holds when it's saved as a file. Pure.

import type { Shown } from './filePreview'

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/svg+xml': 'svg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a' }

/** A file name from the card's title, with the extension for what it is. */
export function fileNameFor(artifact: Shown): string {
  const ext = artifact.kind === 'html' ? 'html' : (EXTENSIONS[artifact.mediaType] ?? artifact.mediaType.split('/')[1]?.replace(/[^a-z0-9]/gi, '') ?? 'bin')
  const title = (artifact.title ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/^[. ]+/, '').trim()
  const stem = title.toLowerCase().endsWith(`.${ext}`) ? title.slice(0, -(ext.length + 1)) : title
  return `${stem.slice(0, 60).replace(/[. ]+$/, '') || 'Untitled'}.${ext}`
}

export const bytesOfArtifact = (artifact: Shown): Uint8Array =>
  artifact.kind === 'html' ? new TextEncoder().encode(artifact.html) : Uint8Array.from(atob(artifact.data), (c) => c.charCodeAt(0))
