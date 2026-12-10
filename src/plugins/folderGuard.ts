// A plugin may run any command, but two of them choose which folder is open when they're
// given one, and the open folder is what the "fs" permission is limited to. The user is
// asked first.

import { ask } from '@tauri-apps/plugin-dialog'
import { useWorkspace } from '../stores/workspace'
import { samePath } from '../workspace/fs'

/** Commands whose first argument is a folder to open. */
const OPENS_A_FOLDER = ['workspace.openFolder', 'chat.openIn']

/** The folder `id` would switch to, or null if running it opens none the user hasn't. */
export function folderToConfirm(id: string, args: unknown[], open: string | null): string | null {
  const folder = args[0]
  if (!OPENS_A_FOLDER.includes(id) || typeof folder !== 'string' || !folder) return null
  return open && samePath(folder, open) ? null : folder
}

type Ask = (message: string) => Promise<boolean>

const askUser: Ask = (message) => ask(message, { title: 'Open a folder', kind: 'warning', okLabel: 'Open', cancelLabel: 'Cancel' })

export async function mayExecute(plugin: string, id: string, args: unknown[], confirm: Ask = askUser) {
  const folder = folderToConfirm(id, args, useWorkspace().root)
  return folder === null || confirm(`The plugin "${plugin}" wants to open this folder:\n\n${folder}`)
}
