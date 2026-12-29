// Open files (tabs), unsaved changes, saving, and reacting to changes on disk.
// The text lives here; EditorPane.vue keeps a CodeMirror state per tab (for undo history)
// and syncs with this store.

import { prefs } from '../app/preferences'
import { host } from '../host'
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, triggerRef, watch } from 'vue'
import { baseName, isInside, joinPath, relativeTo, samePath } from '../workspace/fs'
import { cards, groupOfTab, idsOfPath, moveTab as moveGroupTab, neighbor, reconcile, removeTab, renamePath, reveal as showFile, splitOff, tabPath } from '../editor/groups'
import type { DragSource, DropTarget, Node, Side } from '../layout/tree'
import { languageOf } from '../editor/languages'
import { diskEndings, encode, endingsChanged, normalizeEol, type DiskEndings, type Eol, type EolCounts } from '../editor/lineEndings'
import { isPicturePath, MAX_PICTURE_BYTES, pictureDataUrl } from '../markup/files'
import { useEditorExtras } from './editorExtras'
import { useNotifications } from './notifications'
import { useReview } from './review'
import { imageItem, useViewer } from './viewer'
import { useWorkspace } from './workspace'
import { isUnwatched } from '../workspace/tree'

/** Files above this size open as a notice instead of in the editor. */
export const MAX_EDITABLE_BYTES = 2 * 1024 * 1024

/** Ask where to save a new file. Null if the user cancels. */
export type ChooseSavePath = (suggested: string) => Promise<string | null>

// The system's Save As dialog. Tauri also lets the webview reach the file chosen there,
// so it can be anywhere, not only in the open folder.
const askSavePath: ChooseSavePath = (suggested) => host.dialog.save({ title: 'Save As', defaultPath: suggested })

export interface Tab {
  /** For a new file that has no place yet, a stand-in like "untitled:1". */
  path: string
  /** A new file, never saved: saving it asks where. */
  untitled?: boolean
  name: string
  /** The language id from the file name ('text' if none); a chosen one replaces it. */
  language: string
  /** The language was picked from the status bar, so it is used even if its switch in Settings is off. */
  languageChosen?: boolean
  /** Current text in the editor. */
  text: string
  /** Text as last read from or written to disk. */
  savedText: string
  /** Set when the file changed on disk while there were unsaved edits. */
  conflict: boolean
  /** The newer disk text a conflict was about, and the one the user chose to write over. */
  seen?: string
  kept?: string
  /** Why the file can't be edited (too big, binary), if so. */
  unsupported: string | null
  /** Bumped when the store replaces the text (reload), so the view resets its document. */
  revision: number
  // `text` and `savedText` always use "\n" between lines. What the file really uses is kept
  // here, and put back when it is saved, so saving never changes a file's line endings.
  /** The line ending the file is saved with. */
  eol?: Eol
  /** Set while the file mixes line endings (until the user picks one): how many of each. */
  mixed?: EolCounts | null
  /** The endings of the file as last read from or written to disk. */
  onDisk?: DiskEndings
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

  // --- Sides (split view) ---------------------------------------------------------
  // The open files (`tabs`) are the documents. `groups` says where their tabs are: a tree
  // of sides (editor/groups.ts), each with its own tab bar and file in front. One side is
  // the active one, and `activePath` is the file in front there, so everything that asks
  // for "the file being edited" keeps working.
  const groups = shallowRef<Node | null>(null)
  const activeGroup = ref<string | null>(null)

  /** The sides, in drawing order. */
  const sides = computed(() => cards(groups.value))
  const tabOfId = (id: string) => tabs.value.find((t) => t.path === tabPath(id))

  /** Keep the sides in step with the open files and with `activePath`. */
  function syncGroups() {
    const paths = tabs.value.map((t) => t.path)
    let root = reconcile(groups.value, paths, activeGroup.value ?? undefined)
    if (root && activePath.value && paths.includes(activePath.value)) {
      const front = root && cards(root).find((c) => c.id === activeGroup.value)?.front
      // Already in front on the active side: nothing to do.
      if (!front || tabPath(front) !== activePath.value) {
        const shown = showFile(root, activePath.value, activeGroup.value ?? undefined)
        root = shown.root
        activeGroup.value = shown.group
      }
    } else if (!root || !cards(root).some((c) => c.id === activeGroup.value)) {
      activeGroup.value = root ? cards(root)[0]!.id : null
    }
    if (root !== groups.value) groups.value = root
  }
  watch([() => tabs.value.map((t) => t.path).join('\n'), activePath], syncGroups, { flush: 'sync' })

  /** Work on a side: make it the active one, with its front file the file being edited. */
  function focusGroup(group: string) {
    const card = sides.value.find((c) => c.id === group)
    if (!card) return
    activeGroup.value = group
    const path = card.front ? tabPath(card.front) : null
    if (path && path !== activePath.value) activePath.value = path
  }

  /** Bring a tab to the front of its side, and make that side the active one. */
  function activateTab(group: string, id: string) {
    const card = sides.value.find((c) => c.id === group)
    if (!card || !card.tabs.includes(id)) return
    card.front = id
    groups.value = structuredClone(groups.value)
    activeGroup.value = group
    activePath.value = tabPath(id)
  }

  /** A tab at the right-click menu or the split button: show the file on a new side. */
  function splitTab(group: string, id: string, side: Side, copy = true) {
    const result = splitOff(groups.value, group, id, side, copy)
    if (!result) return false
    groups.value = result.root
    activeGroup.value = result.group
    activePath.value = tabPath(result.id)
    return true
  }

  /** Split the active side, showing the file in front on both. */
  function splitActive(side: Side) {
    const card = sides.value.find((c) => c.id === activeGroup.value)
    return card?.front ? splitTab(card.id, card.front, side) : false
  }

  /** Dragging: a tab (or a whole side) to another place. */
  function dropTab(source: DragSource, target: DropTarget) {
    const moved = moveGroupTab(groups.value, source, target)
    if (!moved) return false
    const id = 'panel' in source ? source.panel : 'card' in source ? sides.value.find((c) => c.id === source.card)?.front : undefined
    const landed = id ? groupOfTab(moved, id) : undefined
    // Set before the tree is stored, so what draws it sees the change.
    if (landed && id) landed.front = id
    groups.value = moved
    if (landed && id) {
      activeGroup.value = landed.id
      activePath.value = tabPath(id)
    }
    return true
  }

  /** The file just opened goes to the other side, or to a new one if there is only one. */
  function openBeside() {
    const card = sides.value.find((c) => c.id === activeGroup.value)
    if (!card || card.tabs.length < 2) return
    const id = card.front
    const other = sides.value[(sides.value.indexOf(card) + 1) % sides.value.length]!
    if (other !== card) dropTab({ panel: id }, { to: 'tab', card: other.id })
    else splitTab(card.id, id, 'right', false)
  }

  /** The sides were resized in place: tell what draws them. */
  const resized = () => triggerRef(groups)

  /** How many tabs show this file (more than one when it is open on several sides). */
  const tabsOfPath = (path: string) => idsOfPath(groups.value, path)

  /** Close one tab of a file that another tab shows too. The file stays open. */
  function removeEntry(group: string, id: string) {
    const next = neighbor(groups.value, group, id)
    const was = activeGroup.value === group
    const rest = removeTab(groups.value, id)
    const card = cards(rest).find((c) => c.id === group)
    if (card && next) card.front = next
    groups.value = rest
    if (card && was) activePath.value = tabPath(card.front)
    else if (!card) activeGroup.value = null
    syncGroups()
  }

  const isDirty = (t: Tab) => t.text !== t.savedText || endingsChanged({ eol: t.eol ?? 'lf', mixed: t.mixed ?? null }, t.onDisk)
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
    tabs.value.push({ path, untitled: true, name: `Untitled-${n}`, language: 'text', text: '', savedText: '', conflict: false, unsupported: null, revision: 0, eol: 'lf', mixed: null, onDisk: diskEndings('') })
    activePath.value = path
    panelOpen.value = true
    // Puts the keyboard in the new file, even if it was in the message box.
    reveal.value = { path, line: 1 }
  }

  async function readForEditing(path: string): Promise<{ text: string; unsupported: string | null; endings: DiskEndings }> {
    const size = await fs().size(path)
    const none = diskEndings('')
    if (size > MAX_EDITABLE_BYTES) return { text: '', unsupported: `This file is ${(size / 1024 / 1024).toFixed(1)} MB; Tinkr opens files up to 2 MB.`, endings: none }
    const raw = await fs().readText(path)
    // A NUL character almost always means a binary file (image, archive, compiled code).
    if (raw.includes('\u0000')) return { text: '', unsupported: "This looks like a binary file, so it isn't shown.", endings: none }
    return { text: normalizeEol(raw), unsupported: null, endings: diskEndings(raw) }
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
  async function open(path: string, line: number | null = null, { beside = true } = {}) {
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
      const { text, unsupported, endings } = await readForEditing(path)
      const name = baseName(path)
      const tab: Tab = { path, name, language: languageOf(name), text, savedText: text, conflict: false, unsupported, revision: 0, eol: endings.eol, mixed: endings.mixed, onDisk: endings }
      if (isMarkdownName(name) && !line && !unsupported) tab.preview = prefs.markdownView.get() === 'preview'
      if (line) tab.asText = true
      tabs.value.push(tab)
      activePath.value = path
      if (beside && prefs.openIn.get() === 'beside') openBeside()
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
      const written = encode(text, { eol: tab.eol ?? 'lf', mixed: tab.mixed ?? null }, tab.onDisk)
      await fs().writeText(to, written)
      if (other) close(other.path)
      const name = baseName(to)
      for (const listener of renameListeners) listener(from, to)
      // The tab's places on the sides follow the new path, then the tab itself changes.
      groups.value = renamePath(groups.value, from, to)
      const onDisk = diskEndings(written)
      Object.assign(tab, { path: to, name, language: languageOf(name), languageChosen: false, savedText: text, untitled: false, onDisk, eol: onDisk.eol, mixed: onDisk.mixed })
      if (activePath.value === from) activePath.value = to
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
    // Only the open folder is watched, and not all of it: other tabs may be behind the disk.
    const root = useWorkspace().root
    if (!root || !isInside(tab.path, root) || isUnwatched(root, tab.path)) {
      await onDiskChange([tab.path])
      if (tab.conflict) return false
    }
    try {
      const text = tab.text
      const written = encode(text, { eol: tab.eol ?? 'lf', mixed: tab.mixed ?? null }, tab.onDisk)
      await fs().writeText(tab.path, written)
      tab.savedText = text
      tab.onDisk = diskEndings(written)
      tab.eol = tab.onDisk.eol
      tab.mixed = tab.onDisk.mixed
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
    // After closing the file in front, the one next to it on the same side comes forward.
    const group = activeGroup.value
    const here = group ? idsOfPath(groups.value, tabs.value[i].path).find((id) => groupOfTab(groups.value, id)?.id === group) : undefined
    const sibling = group && here ? neighbor(groups.value, group, here) : null
    const siblingPath = sibling ? tabPath(sibling) : null
    const [closed] = tabs.value.splice(i, 1)
    if (activePath.value === closed.path) {
      const next = siblingPath && tabs.value.some((t) => t.path === siblingPath) ? siblingPath : (tabs.value[Math.min(i, tabs.value.length - 1)]?.path ?? null)
      activePath.value = next
    }
    return true
  }

  /**
   * Files changed on disk (from the workspace watcher). Clean tabs reload silently;
   * tabs with unsaved edits are flagged so the user decides.
   */
  async function onDiskChange(paths: string[]) {
    for (const tab of tabs.value) {
      if (!paths.some((p) => samePath(p, tab.path))) continue
      let read: Awaited<ReturnType<typeof readForEditing>>
      try {
        read = await readForEditing(tab.path)
      } catch {
        continue // deleted or unreadable: keep what's in the editor
      }
      const disk = read.text
      if (disk === tab.savedText) {
        // Same text. Only the line endings may have changed (someone converted the file):
        // note that, unless the user has picked endings of their own.
        if (!endingsChanged({ eol: tab.eol ?? 'lf', mixed: tab.mixed ?? null }, tab.onDisk)) {
          tab.eol = read.endings.eol
          tab.mixed = read.endings.mixed
        }
        tab.onDisk = read.endings
        continue // our own save, or no real change
      }
      if (isDirty(tab)) {
        tab.seen = disk
        tab.conflict = disk !== tab.text && disk !== tab.kept
        continue
      }
      replaceText(tab, disk, read.endings)
    }
  }

  /** Resolve a conflict by taking the disk version. */
  async function reloadFromDisk(path: string) {
    const tab = find(path)
    if (!tab) return
    const read = await readForEditing(tab.path)
    replaceText(tab, read.text, read.endings)
  }

  /**
   * Replace a tab's text from outside its editor and save it: rejecting one change in the
   * side-by-side review. A review decision, not a draft, like a Reject in the inline view.
   */
  async function rewrite(path: string, text: string) {
    const tab = find(path)
    if (!tab || tab.unsupported) return false
    tab.text = text
    tab.revision++
    return save(tab.path)
  }

  /** Save the file with these line endings from now on (the next save writes them). */
  function setEol(path: string, eol: Eol) {
    const tab = find(path)
    if (!tab || tab.unsupported) return
    tab.eol = eol
    tab.mixed = null
  }

  /** Color this file as `language` ('text' for none), whatever its name says. */
  function setLanguage(path: string, language: string) {
    const tab = find(path)
    if (!tab || tab.unsupported) return
    tab.language = language
    tab.languageChosen = true
  }

  /** Resolve a conflict by keeping the editor's text (the next save overwrites disk). */
  function keepMine(path: string) {
    const tab = find(path)
    if (!tab) return
    tab.conflict = false
    tab.kept = tab.seen
  }

  function replaceText(tab: Tab, text: string, endings: DiskEndings) {
    tab.text = text
    tab.savedText = text
    tab.onDisk = endings
    tab.eol = endings.eol
    tab.mixed = endings.mixed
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
    groups, activeGroup, sides, tabOfId, tabsOfPath, focusGroup, activateTab, splitTab, splitActive, dropTab, removeEntry, resized,
    isDirty, newFile, onRenamed, open, updateText, setEol, setLanguage, rewrite, save, saveAll, close, onDiskChange, reloadFromDisk, keepMine,
  }
})
