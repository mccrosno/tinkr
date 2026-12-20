// Opening and closing folders, and opening a past chat in its own folder. The `core`
// built-in plugin registers these as commands (workspace.openFolder, chat.openIn, ...),
// so any plugin, button or shortcut uses the same path.

import { watch } from 'vue'
import { useChat } from '../stores/chat'
import { useLayout } from '../stores/layout'
import { useReview } from '../stores/review'
import { useWorkspace } from '../stores/workspace'
import { samePath } from '../workspace/fs'
import { mainFolder } from '../chat/projects'
import { chatProjects } from './chatProjects'

/**
 * The chat works in the open folder, and switching folders starts a new conversation.
 * `immediate` because the folder may be open already: a watch alone hears only changes,
 * and Claude would then work in the home folder while the window showed the project.
 */
export function keepChatInFolder() {
  const chat = useChat()
  const ws = useWorkspace()
  return watch(() => ws.root, (root) => void chat.setProject(root), { immediate: true })
}

/**
 * What belongs to the old folder: its pending review. Editor tabs stay (a tab holds a whole
 * path, so it still reads and saves), and so do terminals.
 */
function leaveFolder() {
  useReview().clear()
}

/**
 * Open a folder (a path, or pick one). Opening it yourself brings the Files panel to
 * the front; `showFiles: false` leaves the panels as they are (when a chat from another
 * folder is being opened from the Chats list).
 */
export async function openFolder(path?: string, { showFiles = true, onLeaving = () => {} } = {}) {
  onLeaving()
  const ws = useWorkspace()
  const before = ws.root
  if (path) await ws.openFolder(path)
  else await ws.pickAndOpen()
  if (ws.root !== before) {
    leaveFolder()
    if (showFiles) useLayout().show('files')
  }
}

export async function closeFolder({ onLeaving = () => {} } = {}) {
  onLeaving()
  leaveFolder()
  await useWorkspace().closeFolder()
}

/**
 * A chat project's overview, in its main folder if it has one: a message sent there starts a
 * chat in it. A folder that can't be opened shows the overview where you are.
 */
export async function openProjectChat(id: string) {
  const chat = useChat()
  const ws = useWorkspace()
  const project = chatProjects.get(id)
  const folder = project ? mainFolder(project) : null
  if (folder && !chat.isHere(folder)) {
    await openFolder(folder, { showFiles: false })
    await chat.setProject(ws.root)
  }
  chat.openProject(id)
}

/**
 * Open a chat from the all-folders list that belongs to another folder: switch to that
 * folder (or close the folder, for a chat without one) the usual way, then show the chat.
 */
export async function openChatIn(folder: string | null, sessionId: string) {
  const chat = useChat()
  const ws = useWorkspace()
  if (chat.openingChat) return // one at a time
  // Switching folders can take a while: have the chat say it's opening from the start.
  const onLeaving = () => {
    chat.switchingToChat = true
    useLayout().show('chat') // it may have been closed
  }
  try {
    if (folder === null) await closeFolder({ onLeaving })
    else await openFolder(folder, { showFiles: false, onLeaving })
    const arrived = folder === null ? ws.root === null : !!ws.root && samePath(ws.root, folder)
    if (!arrived) {
      // The folder couldn't be opened (moved or deleted): say so in the list.
      if (ws.error) chat.chatsError = `Couldn't open that chat's folder: ${ws.error}`
      return
    }
    await chat.setProject(ws.root)
    await chat.openChat(sessionId)
  } finally {
    chat.switchingToChat = false
  }
}
