// Showing a file or folder in the system's file manager (Explorer, Finder, or the Linux
// one), with the item selected. From the file tree, the editor and links in replies.

import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { useNotifications } from '../stores/notifications'

/** The name the menus use: one wording that is right on every system. */
export const SHOW_IN_FILE_MANAGER = 'Show in file manager'

/** Show `path` in the file manager. A failure is said in a notification, not thrown. */
export async function showInFileManager(path: string, reveal: (path: string) => Promise<unknown> = revealItemInDir): Promise<boolean> {
  try {
    await reveal(path)
    return true
  } catch (e) {
    useNotifications().show({ level: 'warn', text: `Couldn't show ${path} in the file manager: ${e instanceof Error ? e.message : String(e)}` })
    return false
  }
}
