// The editor's open files. Tabs stay when the folder changes, and settings.json keeps the
// list so they are back after a restart. A new file that was never saved has nothing to
// reopen. Also keeps tabs from outside the open folder, which isn't watched, up to date.

import { watch } from 'vue'
import { host } from '../host'
import { useEditor } from '../stores/editor'
import { useSettings } from '../stores/settings'
import { useWorkspace } from '../stores/workspace'
import { isInside } from '../workspace/fs'
import { isUnwatched } from '../workspace/tree'

const KEY = 'editor.openTabs'

interface OpenTabs {
  files: string[]
  active: string | null
  /** The editor was on screen. */
  shown: boolean
}

/** Reopen the last run's files, then keep the list. `allow` lets the page read a file outside the folders it was given. */
export async function keepOpenTabs(allow: (path: string) => Promise<unknown> = (path) => host.fs.allowFile({ path })) {
  const editor = useEditor()
  const settings = useSettings()
  const ws = useWorkspace()

  const saved = settings.appValue<Partial<OpenTabs> | null>(KEY, null)
  const files = Array.isArray(saved?.files) ? saved.files.filter((f) => typeof f === 'string') : []
  for (const file of files) {
    await allow(file).catch(() => {})
    await editor.open(file, null, { beside: false })
  }
  if (files.length) {
    // A file that has since gone is just left out.
    editor.lastError = null
    if (editor.tabs.some((t) => t.path === saved?.active)) editor.activePath = saved!.active!
    editor.panelOpen = !!saved?.shown && editor.tabs.length > 0
  }

  const list = (): OpenTabs => {
    const kept = editor.tabs.filter((t) => !t.untitled).map((t) => t.path)
    return {
      files: kept,
      active: editor.activePath && kept.includes(editor.activePath) ? editor.activePath : null,
      shown: editor.panelOpen && kept.length > 0,
    }
  }
  const stops = [
    watch(
      () => JSON.stringify(list()),
      () => settings.setAppValue(KEY, list().files.length ? list() : undefined),
      { immediate: true },
    ),
    // Back in a folder: what changed while it wasn't watched.
    watch(() => ws.root, () => void editor.onDiskChange(editor.tabs.filter((t) => !t.untitled).map((t) => t.path))),
    watch(
      () => editor.activePath,
      (path) => {
        if (path && !editor.active?.untitled && !(ws.root && isInside(path, ws.root) && !isUnwatched(ws.root, path))) void editor.onDiskChange([path])
      },
    ),
  ]
  return () => stops.forEach((stop) => stop())
}
