// Open files (tabs), unsaved changes, saving, and reacting to changes on disk.
// The text lives here; EditorPane.vue keeps a CodeMirror state per tab (for undo history)
// and syncs with this store.

import { prefs } from '../app/preferences'
import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { baseName, joinPath, relativeTo, samePath } from '../workspace/fs'
import { languageOf } from '../editor/languages'
import { isPicturePath, MAX_PICTURE_BYTES, pictureDataUrl } from '../markup/files'
import { useEditorExtras } from './editorExtras'
import { useNotifications } from './notifications'
import { useReview } from './review'
import { imageItem, useViewer } from './viewer'
import { useWorkspace } from './workspace'

/** Files above this size open as a notice instead of in the editor. */
export const MAX_EDITABLE_BYTES = 2 * 1024 * 1024

/** Ask where to save a new file. Null if the user cancels. */
export type ChooseSavePath = (suggested: string) => Promise<string | null>

// The system's Save As dialog. Tauri also lets the webview reach the file chosen there,
// so it can be anywhere, not only in the open folder.
const askSavePath: ChooseSavePath = (suggested) => saveDialog({ title: 'Save As', defaultPath: suggested })

export interface Tab {
  /** For a new file that has no place yet, a stand-in like "untitled:1". */
  path: string
  /** A new file, never saved: saving it asks where. */
  untitled?: boolean
  name: string
  language: string
  /** Current text in the editor. */
  text: string
  /** Text as last read from or written to disk. */
  savedText: string
  /** Set when the file changed on disk while there were unsaved edits. */
  conflict: boolean
  /** Why the file can't be edited (too big, binary), if so. */
  unsupported: string | null
  /** Bumped when the store replaces the text (reload), so the view resets its document. */
  revision: number
  /** A Markdown file shown as a document instead of its text. */
  preview?: boolean
  /** A file a plugin has a view for, shown as its text instead. */
  asText?: boolean
}

export const isMarkdownName = (name: string) => /\.(md|markdown)$/i.test(name)

export const useEditor = defineStore('editor', () => {
  const tabs = ref<Tab[]>([])
  const activePath = ref<string | null>(null)
  const lastError = ref<string | null>(null)
  /**
   * Whether the editor panel is shown. The chat is the main view; the editor opens
   * beside it when a file is opened (or Claude edits one) and can be hidden again.
   */
  const panelOpen = ref(false)
  /** A line the view still has to scroll to (a "file.ts:42" link), until it has. */
  const reveal = ref<{ path: string; line: number } | null>(null)

  const active = computed(() => tabs.value.find((t) => t.path === activePath.value) ?? null)
  const isDirty = (t: Tab) => t.text !== t.savedText
  const dirtyCount = computed(() => tabs.value.filter(isDirty).length)
  const find = (path: string) => tabs.value.find((t) => samePath(t.path, path))

  const fs = () => useWorkspace().fs
  let untitledCount = 0
  /** Untitled tabs whose Save As dialog is up. */
  const choosing = new Set<string>()
  const renameListeners = new Set<(from: string, to: string) => void>()

  /** Told when a new file gets its real path, before the tab changes. */
  function onRenamed(listener: (from: string, to: string) => void) {
    renameListeners.add(listener)
    return () => renameListeners.delete(listener)
  }

  /** A blank file in a new tab. Nothing is written to disk until it's saved. */
  function newFile() {
    const n = ++untitledCount
    const path = `untitled:${n}`
    tabs.value.push({ path, untitled: true, name: `Untitled-${n}`, language: 'text', text: '', savedText: '', conflict: false, unsupported: null, revision: 0 })
    activePath.value = path
    panelOpen.value = true
    // Puts the keyboard in the new file, even if it was in the message box.
    reveal.value = { path, line: 1 }
  }

  async function readForEditing(path: string): Promise<{ text: string; unsupported: string | null }> {
    const size = await fs().size(path)
    if (size > MAX_EDITABLE_BYTES) return { text: '', unsupported: `This file is ${(size / 1024 / 1024).toFixed(1)} MB; Tinkr opens files up to 2 MB.` }
    const text = await fs().readText(path)
    // A NUL character almost always means a binary file (image, archive, compiled code).
    if (text.includes('\u0000')) return { text: '', unsupported: "This looks like a binary file, so it isn't shown." }
    return { text, unsupported: null }
  }

  /** Counts pictures asked for, so a slow one doesn't cover one asked for after it. */
  let pictures = 0

  /** A picture isn't edited as text: it opens in the viewer, where it can be marked up. */
  async function showPicture(path: string) {
    const asked = ++pictures
    const name = baseName(path)
    try {
      const size = await fs().size(path)
      if (size > MAX_PICTURE_BYTES) {
        throw `it's ${(size / 1024 / 1024).toFixed(1)} MB, and Tinkr shows pictures up to ${MAX_PICTURE_BYTES / 1024 / 1024} MB.`
      }
      const src = pictureDataUrl(path, await fs().readBytes(path))
      if (asked !== pictures) return
      const root = useWorkspace().root
      useViewer().open(imageItem({ src, title: name, note: relativeTo(root, path) }, 'tinkr'))
    } catch (e) {
      lastError.value = `Couldn't open ${name}: ${e}`
      // The editor panel, which shows `lastError`, may well be closed.
      useNotifications().show({ level: 'warn', text: lastError.value })
    }
  }

  /**
   * Open a file in a tab (or bring its tab forward), at a line if one is given. A picture
   * is shown in the viewer instead; then, as when opening fails, this returns null.
   */
  async function open(path: string, line: number | null = null) {
    lastError.value = null
    const existing = find(path)
    // A plugin with a view for pictures of this type shows them in a tab instead.
    if (!existing && isPicturePath(path) && !useEditorExtras().viewerFor(path)) {
      await showPicture(path)
      return null
    }
    panelOpen.value = true
    if (existing) {
      activePath.value = existing.path
      if (line) {
        // A line is in the text, not in a preview of it.
        existing.preview = false
        existing.asText = true
        reveal.value = { path: existing.path, line }
      }
      return existing
    }
    try {
      const { text, unsupported } = await readForEditing(path)
      const name = baseName(path)
      const tab: Tab = { path, name, language: languageOf(name), text, savedText: text, conflict: false, unsupported, revision: 0 }
      if (isMarkdownName(name) && !line && !unsupported) tab.preview = prefs.markdownView.get() === 'preview'
      if (line) tab.asText = true
      tabs.value.push(tab)
      activePath.value = path
      if (line && !unsupported) reveal.value = { path, line }
      return tab
    } catch (e) {
      lastError.value = `Couldn't open ${baseName(path)}: ${e}`
      return null
    }
  }

  function updateText(path: string, text: string) {
    const tab = find(path)
    if (tab) tab.text = text
  }

  /** The first save of a new file: ask where, write it there, and make the tab that file. */
  async function saveAs(tab: Tab, choose: ChooseSavePath) {
    const from = tab.path
    if (choosing.has(from)) return false
    choosing.add(from)
    lastError.value = null
    try {
      const root = useWorkspace().root
      const suggested = `${tab.name}.txt`
      const to = await choose(root ? joinPath(root, suggested) : suggested)
      // Cancelled, or the tab was closed while the dialog was up.
      if (!to || !tabs.value.includes(tab)) return false
      const other = find(to)
      if (other && isDirty(other)) {
        lastError.value = `${other.name} is open with unsaved changes. Save or close it first, or choose another name.`
        return false
      }
      const text = tab.text
      await fs().writeText(to, text)
      if (other) close(other.path)
      const name = baseName(to)
      for (const listener of renameListeners) listener(from, to)
      if (activePath.value === from) activePath.value = to
      Object.assign(tab, { path: to, name, language: languageOf(name), savedText: text, untitled: false })
      useReview().noteText(to, text)
      return true
    } catch (e) {
      lastError.value = `Couldn't save ${tab.name}: ${e}`
      return false
    } finally {
      choosing.delete(from)
    }
  }

  async function save(path = activePath.value, choose = askSavePath) {
    const tab = path ? find(path) : undefined
    if (!tab || tab.unsupported) return false
    if (tab.untitled) return saveAs(tab, choose)
    try {
      const text = tab.text
      await fs().writeText(tab.path, text)
      tab.savedText = text
      tab.conflict = false
      // Hand edits to a file under review change what's left to review.
      useReview().noteText(tab.path, text)
      return true
    } catch (e) {
      lastError.value = `Couldn't save ${tab.name}: ${e}`
      return false
    }
  }

  async function saveAll() {
    for (const t of tabs.value.filter(isDirty)) await save(t.path)
  }

  /** Close a tab. Returns false if it has unsaved changes and `force` isn't set. */
  function close(path: string, force = false) {
    const i = tabs.value.findIndex((t) => samePath(t.path, path))
    if (i < 0) return true
    if (isDirty(tabs.value[i]) && !force) return false
    const [closed] = tabs.value.splice(i, 1)
    if (activePath.value === closed.path) activePath.value = tabs.value[Math.min(i, tabs.value.length - 1)]?.path ?? null
    return true
  }

  function closeAll() {
    tabs.value = []
    activePath.value = null
    reveal.value = null
    panelOpen.value = false
  }

  /**
   * Files changed on disk (from the workspace watcher). Clean tabs reload silently;
   * tabs with unsaved edits are flagged so the user decides.
   */
  async function onDiskChange(paths: string[]) {
    for (const tab of tabs.value) {
      if (!paths.some((p) => samePath(p, tab.path))) continue
      let disk: string
      try {
        disk = (await readForEditing(tab.path)).text
      } catch {
        continue // deleted or unreadable: keep what's in the editor
      }
      if (disk === tab.savedText) continue // our own save, or no real change
      if (isDirty(tab)) {
        tab.conflict = disk !== tab.text
        continue
      }
      replaceText(tab, disk)
    }
  }

  /** Resolve a conflict by taking the disk version. */
  async function reloadFromDisk(path: string) {
    const tab = find(path)
    if (!tab) return
    replaceText(tab, (await readForEditing(tab.path)).text)
  }

  /** Resolve a conflict by keeping the editor's text (the next save overwrites disk). */
  function keepMine(path: string) {
    const tab = find(path)
    if (tab) tab.conflict = false
  }

  function replaceText(tab: Tab, text: string) {
    tab.text = text
    tab.savedText = text
    tab.conflict = false
    tab.revision++
  }

  /** Files opened from the Changes panel: the text each is compared with. */
  const compare = ref<Record<string, string>>({})
  function setCompare(path: string, before: string) {
    compare.value = { ...compare.value, [find(path)?.path ?? path]: before }
  }
  /** Stop marking changes in files that no longer have any. */
  function keepCompared(paths: string[]) {
    const kept = Object.entries(compare.value).filter(([path]) => paths.some((p) => samePath(p, path)))
    if (kept.length !== Object.keys(compare.value).length) compare.value = Object.fromEntries(kept)
  }

  function dropCompared(paths: string[]) {
    keepCompared(Object.keys(compare.value).filter((path) => !paths.some((p) => samePath(p, path))))
  }

  return {
    compare, setCompare, keepCompared, dropCompared,
    tabs, activePath, active, lastError, dirtyCount, panelOpen, reveal,
    isDirty, newFile, onRenamed, open, updateText, save, saveAll, close, closeAll, onDiskChange, reloadFromDisk, keepMine,
  }
})
