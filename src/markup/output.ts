// Where a marked-up picture goes: into the message box, onto the clipboard or into a file.
// Drawing the picture is `draw.ts`; these take what it made.

import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { imageUrl } from '../chat/attachments'
import { useChat } from '../stores/chat'
import { useMarkup } from '../stores/markup'
import { useWorkspace } from '../stores/workspace'
import { joinPath } from '../workspace/fs'
import { markupName } from './files'
import { notesText, withNotes, type History } from './model'

/**
 * Put the marked-up picture in the message box, in the place of attachment `replace` if it
 * is still there, with the numbered notes in the message. False if it couldn't be
 * attached; the chat's `attachError` then says why.
 */
export async function addToMessage(marked: { png: Blob; source: string; name: string; history: History; replace?: number }) {
  const chat = useChat()
  const markup = useMarkup()
  const added = await chat.putAttachment(new File([marked.png], markupName(marked.name), { type: 'image/png' }), marked.replace)
  if (!added) return false
  const before = markup.find(marked.source)?.notes ?? ''
  const notes = notesText(marked.history.doc, added.name)
  chat.draft = withNotes(chat.draft, notes, before)
  markup.keep({ src: marked.source, name: marked.name, history: marked.history, notes })
  // The thumbnail in the message box opens with the marks still movable.
  markup.copied(imageUrl(added), marked.source)
  return true
}

/**
 * Put a PNG on the clipboard. Call it straight from the click or key press, with the
 * picture still being made: WebKit refuses the clipboard once anything has been awaited.
 */
export function copyPng(png: Promise<Blob>): Promise<void> {
  // If the clipboard refuses first, a picture that then fails has nobody else listening.
  png.catch(() => {})
  try {
    return navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
  } catch (e) {
    return Promise.reject(e)
  }
}

export type ChoosePicturePath = (suggested: string) => Promise<string | null>

// The system's Save As dialog. Tauri lets the webview write the file chosen there.
const askPicturePath: ChoosePicturePath = (suggested) =>
  saveDialog({ title: 'Save picture', defaultPath: suggested, filters: [{ name: 'PNG picture', extensions: ['png'] }] })

const isPng = (path: string) => /\.png$/i.test(path)

/** Save a PNG where the user says. Returns the path, or null if they cancelled. */
export async function savePng(png: Promise<Blob>, name: string, choose: ChoosePicturePath = askPicturePath) {
  png.catch(() => {})
  const root = useWorkspace().root
  let path = await choose(root ? joinPath(root, name) : name)
  // Some dialogs (Linux) don't add the extension. Asking again, rather than adding it here,
  // is what lets the webview write that file, and asks before replacing one.
  if (path && !isPng(path)) path = await choose(`${path}.png`)
  if (!path) return null
  if (!isPng(path)) throw new Error('Pictures are saved as PNG: give it a name ending in .png.')
  await useWorkspace().fs.writeBytes(path, new Uint8Array(await (await png).arrayBuffer()))
  return path
}
