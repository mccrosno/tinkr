// "Export…" in the chat and project menus: build the zip, ask where it goes, write it. The
// Save dialog both asks before replacing a file and lets the app write the one chosen.

import { save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import { useNotifications } from '../stores/notifications'
import type { Export } from './exportZip'
import { SHOW_IN_FILE_MANAGER, showInFileManager } from './fileManager'

/** Where to save, and writing there; tests and the app give their own. */
export interface ExportTarget {
  choose(name: string): Promise<string | null>
  write(path: string, bytes: Uint8Array): Promise<void>
}

const dialog: ExportTarget = {
  choose: (name) => save({ title: 'Export', defaultPath: name, filters: [{ name: 'Zip', extensions: ['zip'] }] }),
  write: (path, bytes) => writeFile(path, bytes),
}

/**
 * The name is asked for first, so the dialog opens at once and nothing is read if the user
 * cancels. A failure is said in a notification, not thrown.
 */
export async function exportTo(name: string, make: () => Promise<Export>, target: ExportTarget = dialog): Promise<void> {
  const notifications = useNotifications()
  try {
    const path = await target.choose(name)
    if (!path) return
    const made = await make()
    await target.write(path, made.bytes)
    notifications.show({ level: 'info', text: made.report, actions: [{ label: SHOW_IN_FILE_MANAGER, run: () => void showInFileManager(path) }] })
  } catch (e) {
    notifications.show({ level: 'warn', text: `Couldn’t export: ${e instanceof Error ? e.message : String(e)}` })
  }
}
