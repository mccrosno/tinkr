// Closing a file's tab in the editor, asking first if that would lose changes.

import { host } from '../host'
import { useEditor } from '../stores/editor'

export async function closeFile(path: string) {
  const editor = useEditor()
  if (editor.close(path)) return
  const tab = editor.tabs.find((t) => t.path === path)
  const discard = await host.dialog.ask({
    message: `${tab?.name ?? 'This file'} has unsaved changes. Close it anyway?`,
    title: 'Unsaved changes',
    kind: 'warning',
    okLabel: 'Discard changes',
    cancelLabel: 'Cancel',
  })
  if (discard) editor.close(path, true)
}
