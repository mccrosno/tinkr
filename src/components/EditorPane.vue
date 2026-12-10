<script setup lang="ts">
// One CodeMirror view, many documents: each tab has its own EditorState (keeping its
// undo history, cursor and scroll), swapped in when the tab becomes active.
//
// Files Claude changed show an inline diff against their review baseline
// (@codemirror/merge), with Accept/Reject on each changed chunk. Selected code can be
// sent to the chat with "Ask Claude" / "Request changes" (popup, shortcuts, right-click).
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { basicSetup } from 'codemirror'
import { Annotation, Compartment, EditorState, type Extension, type StateEffect } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { indentWithTab } from '@codemirror/commands'
import { getOriginalDoc, goToNextChunk, unifiedMergeView, updateOriginalDoc } from '@codemirror/merge'
import { prefs } from '../app/preferences'
import { askClaude, selectionRef } from '../editor/askClaude'
import { conflictChoices } from '../editor/conflicts'
import { reviewGutter } from '../editor/reviewGutter'
import { useBranchReview } from '../stores/branchReview'
import CommentBox from './git/CommentBox.vue'
import { useGit } from '../stores/git'
import { chunkButton } from '../editor/chunkButtons'
import { lineAfterEdit, lineAfterReload, pluginMarks } from '../editor/decorations'
import { provideCursor, provideSelection, selectionMaybeChanged } from '../editor/selectionBridge'
import { useEditorExtras, type DecorationSetEntry, type MarginEntry } from '../stores/editorExtras'
import { loadLanguage } from '../editor/languages'
import { editorPreferences, editorShortcuts } from '../editor/settings'
import { tinkrTheme } from '../editor/theme'
import type { RefPurpose } from '../chat/refs'
import { useChat } from '../stores/chat'
import { useEditor, type Tab } from '../stores/editor'
import { useKeybindings } from '../stores/keybindings'
import { useAppearance } from '../stores/appearance'
import { usePlugins } from '../stores/plugins'
import { useReview } from '../stores/review'
import { useWorkspace } from '../stores/workspace'
import { isInside, baseName, relativeTo, samePath } from '../workspace/fs'
import { PANEL_ICONS, UI_ICONS } from '../builtins/icons'
import { SHOW_IN_FILE_MANAGER, showInFileManager } from '../app/fileManager'
import AppIcon from './AppIcon.vue'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'

const editor = useEditor()
const plugins = usePlugins()
const keys = useKeybindings()
const review = useReview()
const git = useGit()
const chat = useChat()
const ws = useWorkspace()
const host = ref<HTMLElement>()
let view: EditorView | null = null
let shownPath: string | null = null
// `at` is where the document's extensions look up their path, so a new file can get its
// real one without losing its undo history.
const states = new Map<string, { state: EditorState; revision: number; at: { path: string } }>()
const language = new Compartment()
/** Holds what follows Settings: font size, indentation, line wrapping. */
const preferences = new Compartment()
/** Holds the diff view for a file under review (empty otherwise). */
const reviewDiff = new Compartment()
/** The baseline each document's diff currently compares against (absent = no diff). */
const shownBaselines = new Map<string, string | null>()
const menu = ref<{ x: number; y: number } | null>(null)

/** Plugins' marks on lines (`api.editor.decorate`). */
const extras = useEditorExtras()
const marks = new Compartment()
/** What each document is marked with now, so only a change redoes it. */
const shownMarks = new Map<string, DecorationSetEntry[]>()
const shownMargins = new Map<string, MarginEntry[]>()
/** Only files in the open folder have a margin to claim: not new files, or ones outside it. */
const marginsOf = (path: string) => (ws.root && isInside(path, ws.root) ? extras.marginsFor(path) : [])
function marksFor(path: string): Extension {
  const sets = extras.decorationsFor(path)
  const margins = marginsOf(path)
  shownMarks.set(path, sets)
  shownMargins.set(path, margins)
  return pluginMarks(sets.flatMap((s) => s.list), path, margins)
}
/** Marks a document read again from disk, which is not the user editing it. */
const fromDisk = Annotation.define<boolean>()

/** The line the cursor is on, for plugins (`api.editor.cursor`). */
const stopProvidingCursor = provideCursor(() =>
  view && shownPath && !editor.active?.untitled ? { path: shownPath, line: view.state.doc.lineAt(view.state.selection.main.head).number } : null,
)
onBeforeUnmount(stopProvidingCursor)

/** What is selected in the file in front, for plugins (`api.editor.selection`). */
function selected() {
  if (!view || !shownPath || editor.active?.untitled || view.state.selection.main.empty) return null
  const { fromLine, toLine, text } = selectionRef(view.state, shownPath, shownPath, 'question')
  return { path: shownPath, fromLine, toLine, text }
}
const stopProviding = provideSelection(selected)
onBeforeUnmount(() => {
  stopProviding()
  selectionMaybeChanged()
})

/** The diff extension for a baseline. A created file (null) compares against empty text. */
function diffFor(baseline: string | null | undefined): Extension {
  if (baseline === undefined) return []
  return unifiedMergeView({ original: baseline ?? '', mergeControls: chunkButton, gutter: true, syntaxHighlightDeletions: true })
}

/** What has changed since git last saw the file. Review of Claude's edits comes first. */
const gitDiff = new Compartment()
function comparison(path: string): Extension {
  const found = review.find(path) ? undefined : Object.entries(editor.compare).find(([p]) => samePath(p, path))
  return found ? unifiedMergeView({ original: found[1], mergeControls: false, gutter: true, syntaxHighlightDeletions: true }) : []
}

/** The "+" for comments, on files of an open branch review. */
const branchReview = useBranchReview()
const commentGutter = new Compartment()
const commenting = ref<{ x: number; y: number; path: string; line: number; code: string } | null>(null)
function commentsFor(path: string): Extension {
  const file = branchReview.fileAt(path)
  if (!file) return []
  const lines = new Set(branchReview.comments.flatMap((c) => (c.path === file.path && c.line !== null ? [c.line] : [])))
  return reviewGutter(lines, (line, code, x, y) => (commenting.value = { x, y, path: file.path, line, code }))
}

/** Send the selection (or the cursor's line) to the chat composer. */
function ask(purpose: RefPurpose) {
  if (!view || !shownPath) return
  // Claude has no way to find a file that isn't on disk.
  if (editor.active?.untitled) {
    editor.lastError = 'Save the file first, then ask Claude about it.'
    return
  }
  chat.addRef(selectionRef(view.state, shownPath, relativeTo(ws.root, shownPath), purpose))
}

const SHORTCUT_FOR = { question: 'editor.askClaude', change: 'editor.requestChanges' } as const

// Plain (non-reactive) list so the update listener can't trigger Vue work per keystroke.
function extensionsFor(at: { path: string }): Extension[] {
  const underReview = review.find(at.path)
  if (underReview) shownBaselines.set(at.path, underReview.baseline)
  return [
    editorShortcuts({
      'editor.save': () => void editor.save(at.path),
      'editor.askClaude': () => ask('question'),
      'editor.requestChanges': () => ask('change'),
    }),
    basicSetup,
    keymap.of([indentWithTab]),
    preferences.of(editorPreferences()),
    language.of([]),
    reviewDiff.of(diffFor(underReview ? underReview.baseline : undefined)),
    gitDiff.of(comparison(at.path)),
    commentGutter.of(commentsFor(at.path)),
    marks.of(marksFor(at.path)),
    conflictChoices({ sides: () => git.sides, ask: () => git.askClaude(relativeTo(ws.root, at.path)) }),
    tinkrTheme,
    askClaude({
      ask,
      hint: (label, purpose) => keys.hint(label, SHORTCUT_FOR[purpose]),
      contextMenu: (x, y) => (menu.value = { x, y }),
    }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) editor.updateText(at.path, u.state.doc.toString())
      if (u.docChanged || u.selectionSet) selectionMaybeChanged()
      for (const tr of u.transactions) {
        // Plugins' marks stay with their lines.
        if (tr.docChanged && !tr.annotation(fromDisk) && shownMarks.get(at.path)?.length) {
          extras.moveDecorations(at.path, (line) => lineAfterEdit(tr.startState.doc, tr.newDoc, tr.changes, line))
        }
        // "Accept" on a chunk moves the diff's baseline forward: tell the review store.
        if (tr.effects.some((e) => e.is(updateOriginalDoc))) {
          const accepted = getOriginalDoc(u.state).toString()
          shownBaselines.set(at.path, accepted) // so the store update below doesn't reset the diff
          review.setBaseline(at.path, accepted)
        }
        // "Reject" on a chunk puts the old text back in the document. That's a review
        // decision, not a draft, so save it to disk right away.
        if (tr.isUserEvent('revert')) queueMicrotask(() => editor.save(at.path))
      }
    }),
  ]
}

function createState(tab: Tab) {
  const at = { path: tab.path }
  const state = EditorState.create({ doc: tab.text, extensions: extensionsFor(at) })
  states.set(tab.path, { state, revision: tab.revision, at })
  highlight(at, tab.name)
  return state
}

/** Load the grammar in the background, then switch it on for this document. */
function highlight(at: { path: string }, name: string) {
  loadLanguage(name).then((lang) => {
    if (lang) reconfigure(at.path, language.reconfigure(lang))
  })
}

// A new file was saved: its document moves to the real path.
const stopRenaming = editor.onRenamed((from, to) => {
  const entry = states.get(from)
  if (!entry) return
  states.delete(from)
  states.set(to, entry)
  entry.at.path = to
  if (shownPath === from) shownPath = to
  reconfigure(to, marks.reconfigure(marksFor(to)))
  highlight(entry.at, baseName(to))
})
onBeforeUnmount(stopRenaming)

/** Apply an effect to a document, whether it's on screen or stored away. */
function reconfigure(path: string, effect: StateEffect<unknown>) {
  if (shownPath === path && view) view.dispatch({ effects: effect })
  else {
    const entry = states.get(path)
    if (entry) entry.state = entry.state.update({ effects: effect }).state
  }
}

function show(tab: Tab | null) {
  if (!view) return
  // Remember the outgoing document's state (undo history, selection).
  if (shownPath && states.has(shownPath)) states.get(shownPath)!.state = view.state
  menu.value = null
  commenting.value = null
  // Swapping documents isn't a transaction, so the selection is announced from here.
  selectionMaybeChanged()
  if (!tab || tab.unsupported) {
    shownPath = null
    return
  }
  const entry = states.get(tab.path)
  view.setState(entry ? entry.state : createState(tab))
  shownPath = tab.path
  // Take the keyboard focus, unless the user is typing somewhere else (the chat box or
  // a terminal) and the file opened because Claude changed it.
  const typingElsewhere = document.activeElement instanceof HTMLTextAreaElement || document.activeElement instanceof HTMLInputElement
  if (!typingElsewhere || host.value?.contains(document.activeElement)) view.focus()
}

/** Put the cursor on the line that was asked for, in the middle of the view. */
function goToAskedLine() {
  const wanted = editor.reveal
  if (!view || !wanted || !shownPath || !samePath(wanted.path, shownPath)) return
  const { doc } = view.state
  const at = doc.line(Math.min(Math.max(1, wanted.line), doc.lines)).from
  view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) })
  view.focus()
  editor.reveal = null
}
// A frame later, so a panel that is only now being shown has its size.
const followReveal = () => requestAnimationFrame(goToAskedLine)

onMounted(() => {
  view = new EditorView({ parent: host.value! })
  show(editor.active)
  followReveal()
})
onBeforeUnmount(() => view?.destroy())

watch(() => editor.active, (tab) => show(tab))
watch([() => editor.compare, () => review.find(editor.activePath ?? '')], () => {
  for (const tab of editor.tabs) {
    // Emptied first: a diff view that is only reconfigured keeps its old original text.
    reconfigure(tab.path, gitDiff.reconfigure([]))
    reconfigure(tab.path, gitDiff.reconfigure(comparison(tab.path)))
  }
})
watch([() => branchReview.open, () => branchReview.files, () => branchReview.comments], () => {
  for (const tab of editor.tabs) reconfigure(tab.path, commentGutter.reconfigure(commentsFor(tab.path)))
})
// 'post': after the watch above has put the right document in the view.
watch(() => editor.reveal, followReveal, { flush: 'post' })

// Reloads from disk bump `revision`: replace the document (as one undoable change).
watch(
  () => editor.tabs.map((t) => `${t.path}:${t.revision}`).join('|'),
  () => {
    for (const tab of editor.tabs) {
      const entry = states.get(tab.path)
      if (!entry || entry.revision === tab.revision) continue
      entry.revision = tab.revision
      const current = shownPath === tab.path && view ? view.state : entry.state
      const tr = current.update({ changes: { from: 0, to: current.doc.length, insert: tab.text }, annotations: fromDisk.of(true) })
      if (shownPath === tab.path && view) view.dispatch(tr)
      else entry.state = tr.state
      // The whole text was replaced: find the marked lines in it, and draw them again.
      if (shownMarks.get(tab.path)?.length) {
        extras.moveDecorations(tab.path, lineAfterReload(current.doc, tr.newDoc))
        reconfigure(tab.path, marks.reconfigure(marksFor(tab.path)))
      }
    }
  },
)

const differs = <T,>(now: T[], before: T[] = []) => now.length !== before.length || now.some((x, i) => x !== before[i])
watch(
  () => [extras.decorations, extras.margins],
  () => {
    for (const path of states.keys()) {
      if (differs(extras.decorationsFor(path), shownMarks.get(path)) || differs(marginsOf(path), shownMargins.get(path))) {
        reconfigure(path, marks.reconfigure(marksFor(path)))
      }
    }
  },
)

// Files entering or leaving review, or a baseline changing (Accept all, a later edit):
// turn each open document's diff on, off, or point it at the new baseline.
watch(
  () => review.files.map((f) => [f.path, f.baseline] as const),
  () => {
    for (const path of states.keys()) {
      const f = review.find(path)
      const want = f ? f.baseline : undefined
      const has = shownBaselines.has(path) ? shownBaselines.get(path) : undefined
      if (want === has) continue
      if (want === undefined) shownBaselines.delete(path)
      else shownBaselines.set(path, want)
      reconfigure(path, reviewDiff.reconfigure(diffFor(want)))
    }
  },
)

// When Claude changes the file on screen, jump to its first change.
const stopFollowing = review.onChanged((path) => {
  if (view && shownPath && path === shownPath) requestAnimationFrame(() => view && goToNextChunk(view))
})
onBeforeUnmount(stopFollowing)

// A theme or plugin may change the font: CodeMirror has to measure its text again.
watch(
  () => useAppearance().revision,
  () => view?.requestMeasure(),
)

// A change in Settings applies to every open document.
watch(
  () => [prefs.editorFontSize.get(), prefs.indentSize.get(), prefs.wordWrap.get()].join(),
  () => {
    const effect = preferences.reconfigure(editorPreferences())
    for (const path of states.keys()) reconfigure(path, effect)
  },
)

// Forget states of closed tabs.
watch(
  () => editor.tabs.map((t) => t.path),
  (paths) => {
    for (const p of [...states.keys()]) {
      if (!paths.includes(p)) {
        states.delete(p)
        shownBaselines.delete(p)
        shownMarks.delete(p)
        shownMargins.delete(p)
      }
    }
  },
)

// Right-click menu: Claude actions first, then the usual clipboard actions.
async function clipboard(action: 'cut' | 'copy' | 'paste') {
  if (!view) return
  const sel = view.state.selection.main
  try {
    if (action === 'paste') {
      const text = await navigator.clipboard.readText()
      view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.paste' })
    } else {
      await navigator.clipboard.writeText(view.state.sliceDoc(sel.from, sel.to))
      if (action === 'cut') view.dispatch({ changes: { from: sel.from, to: sel.to }, userEvent: 'delete.cut' })
    }
  } catch (e) {
    editor.lastError = `Clipboard ${action} failed: ${e}`
  }
  view.focus()
}

/** Plugins' "selection" actions, given the selected lines (a selectionRef without the purpose). */
function pluginItems(): MenuItem[] {
  const path = editor.activePath
  if (!view || !path || editor.active?.untitled) return []
  const r = selectionRef(view.state, path, path, 'question')
  const selection = { path, fromLine: r.fromLine, toLine: r.toLine, text: r.text }
  return plugins.actionsIn('selection').map((a, i) => ({
    label: a.def.title,
    separator: i === 0,
    disabled: (() => {
      try {
        return a.def.isEnabled ? !a.def.isEnabled() : false
      } catch {
        return true
      }
    })(),
    run: () => {
      Promise.resolve()
        .then(() => a.def.run(selection))
        .catch((e) => plugins.addLog(a.plugin, 'error', `action "${a.key}" failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`))
    },
  }))
}

function menuItems(): MenuItem[] {
  const empty = view?.state.selection.main.empty ?? true
  return [
    { label: empty ? 'Ask Claude about this line' : 'Ask Claude', hint: keys.label('editor.askClaude'), run: () => ask('question') },
    { label: 'Request changes', hint: keys.label('editor.requestChanges'), run: () => ask('change') },
    ...pluginItems(),
    { label: 'Cut', hint: 'Ctrl+X', disabled: empty, separator: true, run: () => clipboard('cut') },
    { label: 'Copy', hint: 'Ctrl+C', disabled: empty, run: () => clipboard('copy') },
    { label: 'Paste', hint: 'Ctrl+V', run: () => clipboard('paste') },
    { label: SHOW_IN_FILE_MANAGER, separator: true, disabled: !editor.activePath, run: () => editor.activePath && void showInFileManager(editor.activePath) },
  ]
}

function closeMenu() {
  menu.value = null
  view?.focus()
}
</script>

<template>
  <div class="pane">
    <!-- Over the editor, not instead of it: CodeMirror needs its element from the start. -->
    <div v-if="!editor.active" class="tk-empty">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path :d="PANEL_ICONS.editor" />
      </svg>
      <strong>Nothing open</strong>
      <p>Pick a file in Files, or search for one.</p>
      <button class="tk-button primary" @click="plugins.executeCommand('commands.palette')">Search files</button>
    </div>
    <div v-if="editor.active?.conflict" class="banner" role="alert">
      <span class="what" :title="`${editor.active.name} changed on disk, and you have unsaved edits here`">Changed on disk; you have unsaved edits</span>
      <span class="tk-actions">
        <button class="tk-button primary" @click="editor.keepMine(editor.active.path)">Keep mine</button>
        <button class="quiet" title="Use the version on disk, dropping your edits" @click="editor.reloadFromDisk(editor.active.path)">Use disk</button>
      </span>
    </div>
    <div v-if="editor.active && review.find(editor.active.path)" class="review-bar" data-testid="file-review">
      <span class="dot" aria-hidden="true" />
      <span class="what" title="Claude changed this file">Claude changed this file</span>
      <span class="tk-actions">
        <button class="tk-button primary" title="Accept all changes to this file" @click="review.accept(editor.active.path)">Accept</button>
        <button class="tk-icon-button" title="Reject all changes to this file" aria-label="Reject all changes to this file" @click="review.reject(editor.active.path)">
          <AppIcon :icon="{ path: UI_ICONS.rewind }" />
        </button>
      </span>
    </div>
    <div v-if="editor.active?.unsupported" class="notice">{{ editor.active.unsupported }}</div>
    <div v-show="editor.active && !editor.active.unsupported" ref="host" class="cm-host" :class="{ 'menu-open': menu }" data-testid="editor" />
    <ContextMenu v-if="menu" :x="menu.x" :y="menu.y" :items="menuItems()" @close="closeMenu" />
    <CommentBox v-if="commenting" v-bind="commenting" @close="commenting = null" />
  </div>
</template>

<style scoped>
.pane { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.cm-host { flex: 1; min-height: 0; }
/* The right-click menu already offers the selection actions; hide the popup under it. */
.cm-host.menu-open :deep(.cm-tooltip:has(> .cm-ask-claude)) { display: none; }
.banner, .review-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; padding: 3px 6px 3px 12px; border-bottom: 1px solid var(--tk-border); font-size: calc(13px * var(--tk-text-scale)); }
.banner { border-bottom-color: var(--tk-warn); }
.what { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--tk-accent); }
.tk-actions { margin-left: auto; }
.quiet { padding: 0 6px; border: 0; background: none; color: var(--tk-text-muted); white-space: nowrap; }
.quiet:hover { color: var(--tk-text); }
.notice { margin: 40px auto; color: var(--tk-text-muted); }
.tk-empty svg { width: 40px; height: 40px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; color: var(--tk-text-muted); }
</style>
