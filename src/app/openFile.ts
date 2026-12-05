// Opening a file a link points to. A file in the open folder just opens. One outside it
// opens only if the user allows it: the webview can't read there until Rust adds that one
// file to what it may reach (`allow_file`), which lasts until Tinkr is closed.

import { invoke } from '@tauri-apps/api/core'
import { isPicturePath } from '../markup/files'
import { useEditor } from '../stores/editor'
import { useLayout } from '../stores/layout'
import { useNotifications } from '../stores/notifications'
import { samePath } from '../workspace/fs'

const warn = (text: string) => void useNotifications().show({ level: 'warn', text })

export async function openInEditor(path: string, line: number | null) {
  const editor = useEditor()
  if (await editor.open(path, line)) useLayout().show('editor')
  // A picture opens in the viewer instead of a tab, and says so itself if it can't.
  else if (!isPicturePath(path)) warn(editor.lastError ?? "Couldn't open that file.")
}

/** The paths being asked about, so a second click doesn't queue a second question. */
const asking = new Set<string>()

export async function openOutsideFile(
  path: string | null,
  line: number | null,
  allow: (path: string) => Promise<unknown> = (p) => invoke('allow_file', { path: p }),
) {
  if (!path) return warn("No folder is open, so Tinkr can't tell where that file is.")
  // Just reaching for a network path can send the Windows sign-in to that server.
  if (/^[\\/]{2}/.test(path)) return warn("Tinkr doesn't open network files from a link.")
  // Already in a tab: it was allowed when it was opened.
  if (useEditor().tabs.some((t) => samePath(t.path, path))) return openInEditor(path, line)
  if (asking.has(path) || !(await ask(path))) return
  try {
    await allow(path)
  } catch (e) {
    return warn(`Couldn't open that file: ${e}`)
  }
  await openInEditor(path, line)
}

/** A dialog; anything but the Allow button is a no. */
function ask(path: string) {
  asking.add(path)
  return new Promise<boolean>((resolve) => {
    let allowed = false
    useNotifications().show({
      toast: false,
      level: 'question',
      title: 'Open a file outside this folder?',
      text: `${path}\n\nAllowing lets Tinkr read and save this one file until you close the app.`,
      actions: [
        { label: 'Allow', kind: 'confirm', run: () => (allowed = true) },
        { label: 'Cancel', kind: 'cancel', run: () => {} },
      ],
      // Called once however the dialog goes, after the button's `run`.
      onClose: () => {
        asking.delete(path)
        resolve(allowed)
      },
    })
  })
}
