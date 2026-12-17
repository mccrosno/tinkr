<script setup lang="ts">
// One CodeMirror view, many documents: each tab has its own EditorState (keeping its
// undo history, cursor and scroll), swapped in when the tab becomes active.
//
// Files Claude changed show an inline diff against their review baseline
// (@codemirror/merge), with Accept/Reject on each changed chunk. Selected code can be
// sent to the chat with "Ask Claude" / "Request changes" (popup, shortcuts, right-click).
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Annotation, Compartment, EditorState, type Extension, type StateEffect, Transaction } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { indentWithTab } from '@codemirror/commands'
import { getChunks, getOriginalDoc, goToNextChunk, goToPreviousChunk, unifiedMergeView, updateOriginalDoc } from '@codemirror/merge'
import { prefs, REVIEW_LAYOUTS, type ReviewLayout } from '../app/preferences'
import { askClaude, selectionRef } from '../editor/askClaude'
import { conflictChoices } from '../editor/conflicts'
import { findPanel, findReplaceKey } from '../editor/findPanel'
import { gotoLine } from '../editor/gotoLine'
import { diagnosticsTransaction, languageServerExtension } from '../editor/lsp/bridge'
import { lspManager } from '../editor/lsp/service'
import { diagnosticsOf, onDiagnostics, serverStates } from '../editor/lsp/service'
import { reviewGutter } from '../editor/reviewGutter'
import { useBranchReview } from '../stores/branchReview'
import CommentBox from './git/CommentBox.vue'
import { useGit } from '../stores/git'
import { chunkButton } from '../editor/chunkButtons'
import { changeTicks } from '../editor/changeTicks'
import { changeLabel, currentChunk } from '../editor/reviewNav'
import { lineAfterEdit, lineAfterReload, pluginMarks } from '../editor/decorations'
import { provideCursor, provideSelection, selectionMaybeChanged } from '../editor/selectionBridge'
import { useEditorExtras, type DecorationSetEntry, type MarginEntry } from '../stores/editorExtras'
import { LANGUAGES, languageName, languageOf, loadLanguage, loadLanguageById } from '../editor/languages'
import { useSettingsView } from '../stores/settingsView'
import { describeMixed, EOL_LABEL, normalizeEol, type Eol } from '../editor/lineEndings'
import { editorPreferences, editorShortcuts } from '../editor/settings'
import { selectionText } from '../editor/selectionInfo'
import { tinkrSetup } from '../editor/setup'
import { textPart, tinkrTheme } from '../editor/theme'
import { pluginText, refreshText } from '../editor/pluginText'
import type { RefPurpose } from '../chat/refs'
import { useChat } from '../stores/chat'
import { useDebug } from '../stores/debug'
import { useLayout } from '../stores/layout'
import { useEditor, type Tab } from '../stores/editor'
import { useKeybindings } from '../stores/keybindings'
import { useAppearance } from '../stores/appearance'
import { usePlugins } from '../stores/plugins'
import { useReview } from '../stores/review'
import { useWorkspace } from '../stores/workspace'
import { baseName, isInside, relativeTo, samePath } from '../workspace/fs'
import { PANEL_ICONS, UI_ICONS } from '../builtins/icons'
import { SHOW_IN_FILE_MANAGER, showInFileManager } from '../app/fileManager'
import AppIcon from './AppIcon.vue'
import Tk from './Tk'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'
import ReviewSideBySide from './ReviewSideBySide.vue'

/** Each side of a split has its own pane, showing the file in front of that side. */
const props = defineProps<{ groupId: string }>()

const editor = useEditor()
const plugins = usePlugins()
const group = computed(() => editor.sides.find((c) => c.id === props.groupId))
const current = computed(() => {
  const id = group.value?.front
  return id ? editor.tabOfId(id) : undefined
})
const currentPath = computed(() => current.value?.path ?? null)
/** Only the side being worked in answers for plugins and takes the keyboard focus. */
const isActive = computed(() => editor.activeGroup === props.groupId)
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
/** Whether the editor is wide enough for the minimap (watched below). */
const minimapFits = ref(true)
/** Holds what follows Settings: font size, indentation, line wrapping. */
const preferences = new Compartment()
/** Holds what the language server adds: suggestions, hover, definitions. */
const servers = new Compartment()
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
  view && isActive.value && shownPath && !current.value?.untitled ? { path: shownPath, line: view.state.doc.lineAt(view.state.selection.main.head).number } : null,
)
onBeforeUnmount(stopProvidingCursor)

/** What is selected in the file in front, for plugins (`api.editor.selection`). */
function selected() {
  if (!view || !isActive.value || !shownPath || current.value?.untitled || view.state.selection.main.empty) return null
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
  // CRLF from git against the editor's LF text would mark every line as changed.
  return found ? unifiedMergeView({ original: normalizeEol(found[1]), mergeControls: false, gutter: true, syntaxHighlightDeletions: true }) : []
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

/** The changes of the diff on screen, and the one the cursor is at: "Change 2 of 3" in the review bar. */
const changes = ref({ count: 0, index: -1 })
function trackChanges(state: EditorState) {
  const chunks = getChunks(state)?.chunks ?? []
  const index = currentChunk(chunks, state.selection.main.head)
  if (changes.value.count !== chunks.length || changes.value.index !== index) changes.value = { count: chunks.length, index }
}

/** The review shown as two columns instead of one, for a file under review. */
const side = ref<InstanceType<typeof ReviewSideBySide>>()
const sideBySide = computed(() => prefs.reviewLayout.get() === 'side' && !!current.value && !current.value.unsupported && !!review.find(current.value.path))
const reviewBaseline = computed(() => (current.value ? (review.find(current.value.path)?.baseline ?? '') : ''))
const goNext = () => (sideBySide.value ? side.value?.next() : view && goToNextChunk(view))
const goPrevious = () => (sideBySide.value ? side.value?.previous() : view && goToPreviousChunk(view))

/** Where the cursor is, for the status bar under the editor. */
const position = ref({ line: 1, col: 1 })
/** What the status bar says about the selection ("3 cursors", "12 selected"); empty for a plain cursor. */
const selectionNote = ref('')
function trackPosition(state: EditorState) {
  selectionNote.value = selectionText(state.selection.ranges)
  const head = state.selection.main.head
  const line = state.doc.lineAt(head)
  if (position.value.line !== line.number || position.value.col !== head - line.from + 1) position.value = { line: line.number, col: head - line.from + 1 }
}

/** The status bar's line-ending chip, and the menu that changes it. */
const endingChip = ref<HTMLElement>()
const endingMenu = ref<{ x: number; y: number } | null>(null)
const endingLabel = computed(() => (current.value?.mixed ? 'Mixed' : EOL_LABEL[current.value?.eol ?? 'lf']))
const endingItems = computed<MenuItem[]>(() =>
  (['lf', 'crlf'] as Eol[]).map((eol) => ({
    label: `Use ${EOL_LABEL[eol]}`,
    title: `Save this file with ${EOL_LABEL[eol]} line endings`,
    hint: !current.value?.mixed && current.value?.eol === eol ? 'current' : undefined,
    action: `eol-${eol}`,
    run: () => currentPath.value && editor.setEol(currentPath.value, eol),
  })),
)
function openEndingMenu() {
  const r = endingChip.value?.getBoundingClientRect()
  if (r) endingMenu.value = { x: r.right - 150, y: r.top - 4 }
}

/** The status bar's language chip, and the menu that changes the file's language. */
const languageChip = ref<HTMLElement>()
const languageMenu = ref<{ x: number; y: number } | null>(null)
const languageItems = computed<MenuItem[]>(() => {
  const now = shownLanguage.value
  const on = prefs.languages.get()
  // Every language can be picked for this one file; the ones switched off in Settings say so.
  const item = (id: string, label: string, off = false): MenuItem => ({
    label,
    hint: now === id ? 'current' : off ? 'off in Settings' : undefined,
    action: `language-${id}`,
    run: () => currentPath.value && editor.setLanguage(currentPath.value, id),
  })
  return [
    item('text', 'Plain text'),
    ...LANGUAGES.map((l) => item(l.id, l.name, !on.includes(l.id))),
    {
      label: 'Configure languages…',
      separator: true,
      action: 'language-configure',
      run: () => {
        void plugins.executeCommand('view.account')
        useSettingsView().showSection('Editor')
      },
    },
  ]
})
function openLanguageMenu() {
  const r = languageChip.value?.getBoundingClientRect()
  if (r) languageMenu.value = { x: r.right - 200, y: r.top - 4 }
}

/** Send the selection (or the cursor's line) to the chat composer. */
function ask(purpose: RefPurpose) {
  if (!view || !shownPath) return
  // Claude has no way to find a file that isn't on disk.
  if (current.value?.untitled) {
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
    findPanel,
    findReplaceKey,
    gotoLine,
    tinkrSetup,
    keymap.of([indentWithTab]),
    preferences.of(editorPreferences(minimapFits.value)),
    language.of([]),
    servers.of(languageServerExtension(at)),
    reviewDiff.of(diffFor(underReview ? underReview.baseline : undefined)),
    gitDiff.of(comparison(at.path)),
    commentGutter.of(commentsFor(at.path)),
    marks.of(marksFor(at.path)),
    conflictChoices({ sides: () => git.sides, ask: () => git.askClaude(relativeTo(ws.root, at.path)) }),
    tinkrTheme,
    textPart,
    pluginText({ path: at.path }, { decorators: extras.decoratorsFor, completers: extras.completersFor, foldLabels: extras.foldLabelsFor, hovers: extras.hoversFor }, (p) => languageOf(baseName(p))),
    changeTicks,
    askClaude({
      ask,
      hint: (label, purpose) => keys.hint(label, SHORTCUT_FOR[purpose]),
      contextMenu: (x, y) => (menu.value = { x, y }),
    }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) editor.updateText(at.path, u.state.doc.toString())
      if (u.docChanged || u.selectionSet || u.transactions.some((tr) => tr.reconfigured)) {
        if (u.docChanged || u.selectionSet) selectionMaybeChanged()
        trackPosition(u.state)
        if (!sideBySide.value) trackChanges(u.state)
      }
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
  let state = EditorState.create({ doc: tab.text, extensions: extensionsFor(at) })
  const known = prefs.diagnostics.get() ? diagnosticsOf(tab.path) : null
  if (known) state = state.update(diagnosticsTransaction(state, known.diagnostics)).state
  states.set(tab.path, { state, revision: tab.revision, at })
  highlight(at, tab)
  return state
}

/** Load the grammar in the background, then switch it on for this document. */
function highlight(at: { path: string }, tab: Tab | undefined) {
  if (!tab) return
  const wanted = tab.language
  // A language picked in the status bar is used even if its switch in Settings is off.
  const loading = tab.languageChosen ? loadLanguageById(wanted) : loadLanguage(tab.name, (id) => prefs.languages.get().includes(id))
  loading.then((lang) => {
    if (tab.language === wanted) reconfigure(at.path, language.reconfigure(lang ?? []))
  })
}

/** The language server working on the file in front, for the status line: its name and how it is doing. */
const lspSessionOf = (path: string) => lspManager()?.sessionOf(path) ?? null
const serverChip = computed(() => {
  const tab = current.value
  if (!tab) return null
  const session = serverStates.value.find((_, i) => i >= 0 && lspSessionOf(tab.path)?.key === serverStates.value[i].key)
  if (!session) return null
  const tone: 'ok' | 'warn' | 'danger' = session.status === 'ready' ? 'ok' : session.status === 'failed' ? 'danger' : 'warn'
  const note = session.status === 'ready' ? session.name : `${session.name}: ${session.status}`
  return { label: note, tone, title: session.problem ?? `${session.name} is ${session.status}` }
})

/** What the debugger is doing, for the status line: shown while a program is being debugged. */
const layout = useLayout()
const debug = useDebug()
const debugNote = computed(() => {
  const state = debug.state
  if (state === 'idle') return null
  if (state === 'stopped') {
    const at = debug.stoppedAt
    return { label: at ? `Paused at line ${at.line}` : 'Paused', tone: 'warn' as const, title: 'The program is paused: click to open Run and Debug' }
  }
  return { label: state === 'starting' ? 'Debugger starting…' : 'Debugging', tone: 'ok' as const, title: 'A program is being debugged: click to open Run and Debug' }
})

/** The language the file is colored as now: its switch in Settings may be off. */
const shownLanguage = computed(() => {
  const tab = current.value
  if (!tab) return 'text'
  return tab.languageChosen || prefs.languages.get().includes(tab.language) ? tab.language : 'text'
})

// A new file was saved: its document moves to the real path.
const stopRenaming = editor.onRenamed((from, to) => {
  const entry = states.get(from)
  if (!entry) return
  states.delete(from)
  states.set(to, entry)
  entry.at.path = to
  if (shownPath === from) shownPath = to
  reconfigure(to, marks.reconfigure(marksFor(to)))
  // The tab takes its new path right after the listeners run.
  queueMicrotask(() => highlight(entry.at, editor.tabs.find((t) => t.path === to)))
})
onBeforeUnmount(stopRenaming)

/** Errors from a language server: put on the file's document, on screen or stored away. Ones made for older text are not shown. */
function showDiagnostics(path: string, list: Parameters<typeof diagnosticsTransaction>[1], stale: boolean) {
  if (stale) return
  const entry = states.get(path)
  if (!entry) return
  const on = shownPath === path && view
  const state = on ? view!.state : entry.state
  const spec = diagnosticsTransaction(state, prefs.diagnostics.get() ? list : [])
  if (on) view!.dispatch(spec)
  else entry.state = state.update(spec).state
}
const stopDiagnostics = onDiagnostics((e) => showDiagnostics(e.path, e.diagnostics, e.stale))
onBeforeUnmount(stopDiagnostics)
// Switching errors off in Settings clears them; switching them on shows what the servers last said.
watch(
  () => prefs.diagnostics.get(),
  () => {
    for (const path of states.keys()) showDiagnostics(path, diagnosticsOf(path)?.diagnostics ?? [], false)
  },
)

/** Apply an effect to a document, whether it's on screen or stored away. */
function reconfigure(path: string, effect: StateEffect<unknown>) {
  if (shownPath === path && view) view.dispatch({ effects: effect })
  else {
    const entry = states.get(path)
    if (entry) entry.state = entry.state.update({ effects: effect }).state
  }
}

function show(tab: Tab | null | undefined) {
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
  // The same file may have been typed in on another side while this one was away.
  syncText(tab)
  trackPosition(view.state)
  trackChanges(view.state)
  // Take the keyboard focus, unless the user is typing somewhere else (the chat box or
  // a terminal) and the file opened because Claude changed it. Only the side being
  // worked in takes it.
  if (!isActive.value) return
  const typingElsewhere = document.activeElement instanceof HTMLTextAreaElement || document.activeElement instanceof HTMLInputElement
  if (!typingElsewhere || host.value?.contains(document.activeElement)) view.focus()
}

/**
 * The same file on two sides is one document: text typed on the other side is mirrored here
 * as the smallest change that gets there. It is not a step of this side's undo history.
 */
function syncText(tab: Tab) {
  if (!view || shownPath !== tab.path) return
  const now = view.state.doc.toString()
  if (now === tab.text) return
  let start = 0
  const max = Math.min(now.length, tab.text.length)
  while (start < max && now.charCodeAt(start) === tab.text.charCodeAt(start)) start++
  let end = 0
  while (end < max - start && now.charCodeAt(now.length - 1 - end) === tab.text.charCodeAt(tab.text.length - 1 - end)) end++
  view.dispatch({
    changes: { from: start, to: now.length - end, insert: tab.text.slice(start, tab.text.length - end) },
    annotations: [fromDisk.of(true), Transaction.addToHistory.of(false)],
  })
}
watch(
  () => current.value?.text,
  () => current.value && syncText(current.value),
)

/** Put the cursor on the line that was asked for, in the middle of the view. */
function goToAskedLine() {
  const wanted = editor.reveal
  if (!view || !isActive.value || !wanted || !shownPath || !samePath(wanted.path, shownPath)) return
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
  show(current.value)
  followReveal()
})
onBeforeUnmount(() => view?.destroy())

watch(() => current.value, (tab) => show(tab))
watch([() => editor.compare, () => review.find(currentPath.value ?? '')], () => {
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

// A plugin added, removed or refreshed what it draws on the text.
watch(
  () => extras.textRevision,
  () => {
    if (view) view.dispatch({ effects: refreshText.of(null) })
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
  () => [prefs.editorFontSize.get(), prefs.editorFont.get(), prefs.ligatures.get(), prefs.indentSize.get(), prefs.wordWrap.get(), prefs.bracketColors.get(), prefs.autocomplete.get(), prefs.minimap.get(), prefs.minimapText.get(), minimapFits.value, useAppearance().revision].join(),
  () => {
    const effect = preferences.reconfigure(editorPreferences(minimapFits.value))
    for (const path of states.keys()) reconfigure(path, effect)
  },
)

// The minimap needs room: in a narrow editor it steps aside instead of squeezing the code.
const MINIMAP_MIN_WIDTH = 500
let widthWatcher: ResizeObserver | null = null
watch(host, (el) => {
  widthWatcher?.disconnect()
  widthWatcher = null
  if (!el) return
  widthWatcher = new ResizeObserver(() => {
    // A hidden editor (the side-by-side review is showing) measures 0: keep what it was.
    if (el.clientWidth > 0) minimapFits.value = el.clientWidth >= MINIMAP_MIN_WIDTH
  })
  widthWatcher.observe(el)
})
onBeforeUnmount(() => widthWatcher?.disconnect())

// Switching a language on or off in Settings colors (or stops coloring) its open files.
watch(
  () => prefs.languages.get().join(),
  () => {
    for (const [path, entry] of states) highlight(entry.at, editor.tabs.find((t) => t.path === path))
  },
)

// Changing a file's language from the status bar.
watch(
  () => current.value && `${current.value.path}|${current.value.language}|${current.value.languageChosen}`,
  () => {
    const tab = current.value
    const entry = tab && states.get(tab.path)
    if (tab && entry) highlight(entry.at, tab)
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
  const path = currentPath.value
  if (!view || !path || current.value?.untitled) return []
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
    { label: SHOW_IN_FILE_MANAGER, separator: true, disabled: !currentPath.value, run: () => currentPath.value && void showInFileManager(currentPath.value) },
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
    <div v-if="!current" class="tk-empty">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path :d="PANEL_ICONS.editor" />
      </svg>
      <strong>Nothing open</strong>
      <p>Pick a file in Files, or search for one.</p>
      <button class="tk-button primary" @click="plugins.executeCommand('commands.palette')">Search files</button>
    </div>
    <div v-if="current?.conflict" class="banner" role="alert">
      <span class="what" :title="`${current.name} changed on disk, and you have unsaved edits here`">Changed on disk; you have unsaved edits</span>
      <span class="tk-actions">
        <button class="tk-button primary" @click="editor.keepMine(current.path)">Keep mine</button>
        <button class="quiet" title="Use the version on disk, dropping your edits" @click="editor.reloadFromDisk(current.path)">Use disk</button>
      </span>
    </div>
    <div v-if="current?.mixed" class="banner" role="alert" data-testid="mixed-endings">
      <span class="what" :title="`${current.name} mixes line endings. Saving keeps each line as it was until you pick one.`">This file mixes {{ describeMixed(current.mixed) }}</span>
      <span class="tk-actions">
        <button class="tk-button primary" @click="editor.setEol(current.path, current.eol ?? 'lf')">Use {{ EOL_LABEL[current.eol ?? 'lf'] }}</button>
        <button class="quiet" @click="editor.setEol(current.path, current.eol === 'crlf' ? 'lf' : 'crlf')">Use {{ EOL_LABEL[current.eol === 'crlf' ? 'lf' : 'crlf'] }}</button>
      </span>
    </div>
    <div v-if="current && review.find(current.path)" class="review-bar" data-testid="file-review">
      <span class="dot" aria-hidden="true" />
      <span class="what" title="Claude changed this file">Claude changed this file</span>
      <span v-if="changes.count" class="nav" data-testid="review-nav">
        <span class="count" data-testid="review-count">{{ changeLabel(changes.index, changes.count) }}</span>
        <button class="tk-icon-button" title="Previous change" aria-label="Previous change" data-testid="review-previous" @click="goPrevious">
          <AppIcon :icon="{ path: UI_ICONS.chevronUp }" />
        </button>
        <button class="tk-icon-button" title="Next change" aria-label="Next change" data-testid="review-next" @click="goNext">
          <AppIcon :icon="{ path: UI_ICONS.chevronDown }" />
        </button>
      </span>
      <Tk
        name="segmented"
        size="s"
        label="How the changes are shown"
        data-testid="review-layout"
        :options="REVIEW_LAYOUTS"
        :model-value="prefs.reviewLayout.get()"
        @update:model-value="(v: string) => prefs.reviewLayout.set(v as ReviewLayout)"
      />
      <span class="tk-actions">
        <button class="tk-button primary" title="Accept all changes to this file" @click="review.accept(current.path)">Accept</button>
        <button class="tk-icon-button" title="Reject all changes to this file" aria-label="Reject all changes to this file" @click="review.reject(current.path)">
          <AppIcon :icon="{ path: UI_ICONS.rewind }" />
        </button>
      </span>
    </div>
    <div v-if="current?.unsupported" class="notice">{{ current.unsupported }}</div>
    <ReviewSideBySide
      v-if="sideBySide && current"
      ref="side"
      :key="current.path"
      :name="current.name"
      :baseline="reviewBaseline"
      :text="current.text"
      @accept="(baseline: string) => current && review.setBaseline(current.path, baseline)"
      @reject="(text: string) => current && editor.rewrite(current.path, text)"
      @changes="(info: { count: number; index: number }) => (changes = info)"
    />
    <div v-show="current && !current.unsupported && !sideBySide" ref="host" class="cm-host" :class="{ 'menu-open': menu }" data-testid="editor" />
    <footer v-if="current && !current.unsupported" class="status" data-testid="editor-status" data-tk-part="editor.status">
      <span class="position">Ln {{ position.line }}, Col {{ position.col }}<template v-if="selectionNote"> · <span data-testid="editor-selection">{{ selectionNote }}</span></template></span>
      <span v-if="debugNote" class="ending" data-testid="editor-debug" data-tk-part="editor.debug">
        <button type="button" class="item" :class="`tone-${debugNote.tone}`" :title="debugNote.title" @click="layout.show('debug')"><span class="light" aria-hidden="true" />{{ debugNote.label }}</button>
      </span>
      <span v-if="serverChip" class="ending" data-testid="editor-server" data-tk-part="editor.server">
        <span class="item" :class="`tone-${serverChip.tone}`" :title="serverChip.title"><span class="light" aria-hidden="true" />{{ serverChip.label }}</span>
      </span>
      <span ref="languageChip" class="ending" data-testid="editor-language">
        <button type="button" class="item" title="Language: click to change how this file is colored" @click="openLanguageMenu">{{ languageName(shownLanguage) }}</button>
      </span>
      <span ref="endingChip" class="ending" data-testid="editor-eol">
        <button type="button" class="item" :class="{ 'tone-warn': current.mixed }" title="Line endings: click to change" @click="openEndingMenu">{{ endingLabel }}</button>
      </span>
      <span v-if="minimapFits" class="ending" data-testid="editor-minimap">
        <button type="button" class="item toggle" :class="{ off: !prefs.minimap.get() }" role="switch" :aria-checked="prefs.minimap.get()" :title="prefs.minimap.get() ? 'Minimap: click to hide it' : 'Minimap: click to show it'" @click="prefs.minimap.set(!prefs.minimap.get())"><span class="switch" aria-hidden="true" />Minimap</button>
      </span>
    </footer>
    <ContextMenu v-if="endingMenu" :x="endingMenu.x" :y="endingMenu.y" :items="endingItems" :anchor="endingChip" above @close="endingMenu = null" />
    <ContextMenu v-if="languageMenu" :x="languageMenu.x" :y="languageMenu.y" :items="languageItems" :anchor="languageChip" above @close="languageMenu = null" />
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
.nav { display: inline-flex; flex: none; align-items: center; gap: 2px; }
.count { margin-right: 4px; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); white-space: nowrap; }
.status { display: flex; flex: none; align-items: center; gap: 2px; min-height: 26px; padding: 0 6px 0 12px; border-top: 1px solid var(--tk-border); color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.ending { display: flex; flex: none; }
/* Items are plain text that lights up under the pointer; a dot carries a state's color, a small switch the minimap's. */
.item { display: inline-flex; align-items: center; gap: 6px; padding: 2px 8px; border: 0; border-radius: var(--tk-radius-sm); background: none; color: inherit; font: inherit; white-space: nowrap; }
button.item { cursor: pointer; }
button.item:hover { background: var(--tk-surface-2); color: var(--tk-text); }
.item.tone-warn { color: var(--tk-warn); }
.item.tone-danger { color: var(--tk-danger); }
.light { width: 6px; height: 6px; border-radius: 50%; background: var(--tk-text-muted); }
.tone-ok .light { background: var(--tk-ok); }
.tone-warn .light { background: var(--tk-warn); }
.tone-danger .light { background: var(--tk-danger); }
.tone-accent .light { background: var(--tk-accent); }
.switch { flex: none; box-sizing: border-box; display: flex; align-items: center; justify-content: flex-end; width: 18px; height: 10px; padding: 0 2px; border-radius: 999px; background: var(--tk-accent); transition: background-color calc(0.12s * var(--tk-motion)); }
.switch::after { content: ''; width: 6px; height: 6px; border-radius: 50%; background: var(--tk-window); }
.toggle.off .switch { justify-content: flex-start; background: var(--tk-border); }
.toggle.off .switch::after { background: var(--tk-text-muted); }
.status { container-type: inline-size; }
@container (max-width: 380px) { .item { padding-inline: 5px; } }
.position { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.quiet { padding: 0 6px; border: 0; background: none; color: var(--tk-text-muted); white-space: nowrap; }
.quiet:hover { color: var(--tk-text); }
.notice { margin: 40px auto; color: var(--tk-text-muted); }
.tk-empty svg { width: 40px; height: 40px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; color: var(--tk-text-muted); }
</style>
