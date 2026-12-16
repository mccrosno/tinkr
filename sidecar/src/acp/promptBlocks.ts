// The content blocks of a message to an ACP agent: its text and any attached files.
//
// What an agent takes in a message is its own to say: it answers `initialize` with
// `agentCapabilities.promptCapabilities` ({ image, audio, embeddedContext }). A picture goes
// as an image block to an agent that says it takes them. A PDF or text file goes as an
// embedded resource to one that takes those. Anything the agent can't take is saved to disk
// and the agent is told where it is, as Tinkr does for Claude's other files, so it can read
// the file with its own tools.

import type { Attachment, AttachmentPreview } from '../../../shared/protocol'
import { FILE_TYPE, IMAGE_TYPES, saveAttachment, savedFileLine } from '../attachments'

export interface PromptCapabilities {
  image: boolean
  embeddedContext: boolean
}

/** What the agent's `initialize` answer says it takes in a message. Missing means no. */
export function promptCapabilities(init: unknown): PromptCapabilities {
  const caps = (init as { agentCapabilities?: { promptCapabilities?: { image?: unknown; embeddedContext?: unknown } } } | null | undefined)?.agentCapabilities?.promptCapabilities
  return { image: caps?.image === true, embeddedContext: caps?.embeddedContext === true }
}

/** What the chat keeps to show a sent file again: a picture's bytes, otherwise its name and type. */
export const previewsOf = (attachments: readonly Attachment[]): AttachmentPreview[] =>
  attachments.map((a) => ({ name: a.name, mediaType: a.mediaType, ...(IMAGE_TYPES.has(a.mediaType) ? { data: a.data } : {}) }))

export interface PromptBlocks {
  blocks: object[]
  /** Things the user should hear: a file an agent couldn't take as such. */
  notes: string[]
}

/**
 * The attachments, then the text: pictures and documents do best before the question
 * about them. `save` is where a file the agent can't take goes (a folder of its own).
 */
export function promptBlocks(text: string, attachments: readonly Attachment[], caps: PromptCapabilities, label: string, save: (a: Attachment) => string = saveAttachment): PromptBlocks {
  const blocks: object[] = []
  const notes: string[] = []
  const asFile = (a: Attachment) => blocks.push({ type: 'text', text: savedFileLine(a.name, save(a)) })
  for (const a of attachments) {
    if (IMAGE_TYPES.has(a.mediaType)) {
      if (caps.image) blocks.push({ type: 'image', mimeType: a.mediaType, data: a.data })
      else {
        asFile(a)
        notes.push(`${label} can't take pictures in a message, so ${a.name} was given to it as a file to open instead.`)
      }
    } else if (a.mediaType === FILE_TYPE || !caps.embeddedContext) asFile(a)
    else if (a.mediaType === 'application/pdf') blocks.push({ type: 'resource', resource: { uri: `attachment:///${encodeURIComponent(a.name)}`, mimeType: a.mediaType, blob: a.data } })
    else if (a.mediaType === 'text/plain') blocks.push({ type: 'resource', resource: { uri: `attachment:///${encodeURIComponent(a.name)}`, mimeType: a.mediaType, text: Buffer.from(a.data, 'base64').toString('utf8') } })
    else throw new Error(`can't attach ${a.name}: unsupported type ${a.mediaType}`)
  }
  if (text) blocks.push({ type: 'text', text })
  return { blocks, notes }
}
