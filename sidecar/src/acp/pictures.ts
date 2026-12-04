// Pictures an ACP agent sends: one it generated (Codex's image tool returns it with the
// file it saved, outside the project) or one in its message. Each becomes a card in the
// chat, as Claude's screenshots do.

import type { Artifact } from '../../../shared/protocol'
import { MAX_IMAGE_BYTES } from '../artifacts'

const TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

/** An ACP content block as a picture card, or null if it isn't a picture Tinkr shows. */
export function pictureArtifact(id: string, content: any): Artifact | null {
  const { type, data, mimeType, uri } = content ?? {}
  if (type !== 'image' || !TYPES.has(mimeType) || typeof data !== 'string' || !data) return null
  if (data.length * 0.75 > MAX_IMAGE_BYTES || !/^[A-Za-z0-9+/]+=*$/.test(data)) return null
  // Only a label, and how a reply can name the picture; the file is never read.
  const savedTo = typeof uri === 'string' && uri ? uri.replace(/^file:\/\/(\/(?=[a-z]:))?/i, '').slice(0, 1000) : undefined
  return { id, kind: 'image', title: savedTo?.split(/[\\/]/).pop() || 'Picture', mediaType: mimeType, data, generated: true, ...(savedTo ? { savedTo } : {}) }
}
