<script setup lang="ts">
// The message box's text field: CodeMirror, so Markdown can be drawn as you type with its
// marks hidden (chat/composerEditor.ts). The text is plain; `modelValue` is what is sent.
// It stands in for a textarea, and passes on the events ChatView's keys and menus need.
import { EditorState, Compartment, Prec } from '@codemirror/state'
import { drawSelection, EditorView, keymap, placeholder as placeholderExt } from '@codemirror/view'
import { history, historyKeymap, standardKeymap } from '@codemirror/commands'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { composerMarkdown } from '../chat/composerEditor'
import { forgetRange, rangeOf, replaceRange, type RangeStyle } from '../chat/styledRanges'
import { prefs } from '../app/preferences'
import { composerHub } from '../ui/composerState'

const props = defineProps<{ modelValue: string; placeholder: string; disabled?: boolean }>()
const emit = defineEmits<{
  'update:modelValue': [text: string]
  /** A key was pressed; call `preventDefault` to keep the editor from acting on it. */
  keydown: [e: KeyboardEvent]
  paste: [e: ClipboardEvent]
  /** Where the caret is, in characters. */
  caret: [at: number]
  focus: []
  blur: []
}>()

const host = ref<HTMLDivElement>()
let view: EditorView | null = null
const holders = { placeholder: new Compartment(), editable: new Compartment() }

const makeState = (doc: string) =>
  EditorState.create({
    doc,
    selection: { anchor: doc.length },
    extensions: [
        history(),
        // Ours first: the page decides what Enter and Escape do (send, a menu, a new list item).
        Prec.highest(
          EditorView.domEventHandlers({
            keydown(e) {
              emit('keydown', e)
              return e.defaultPrevented
            },
            paste(e) {
              emit('paste', e)
              return e.defaultPrevented
            },
            focus: () => void emit('focus'),
            blur: () => void emit('blur'),
          }),
        ),
        keymap.of([...historyKeymap, ...standardKeymap]),
        // The cursor is drawn by CodeMirror, not the system, so its style can be chosen.
        drawSelection(),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ 'aria-label': 'Message', 'aria-multiline': 'true', spellcheck: 'true' }),
        holders.placeholder.of(placeholderExt(props.placeholder)),
        holders.editable.of(EditorView.editable.of(!props.disabled)),
        composerMarkdown,
        EditorView.updateListener.of((u) => {
          if (u.docChanged) emit('update:modelValue', u.state.doc.toString())
          if (u.docChanged || u.selectionSet) emit('caret', u.state.selection.main.head)
          // For plugins (api.ui.composer); costs nothing while none listens.
          if (u.docChanged || u.selectionSet || u.focusChanged || u.geometryChanged) composerHub.changed()
        }),
      ],
  })

/** What plugins are told about the box: never what's in it. */
function boxState() {
  const onScreen = !!view?.dom.getClientRects().length
  const focused = onScreen && view!.hasFocus
  const at = focused ? view!.coordsAtPos(view!.state.selection.main.head) : null
  return {
    focused,
    length: view?.state.doc.length ?? 0,
    caret: at ? { x: at.left, y: at.top, height: at.bottom - at.top } : null,
  }
}

let detach: (() => void) | null = null
onMounted(() => {
  view = new EditorView({ parent: host.value!, state: makeState(props.modelValue) })
  detach = composerHub.attach({ state: boxState })
})
onBeforeUnmount(() => {
  detach?.()
  view?.destroy()
})

// Text set from outside (a picked command, the box cleared after sending) starts afresh,
// with nothing to undo: an old edit undone over new text would bring back words from it.
watch(
  () => props.modelValue,
  (text) => {
    if (!view || text === view.state.doc.toString()) return
    view.setState(makeState(text))
    composerHub.changed() // a new state tells the update listener nothing
  },
)
watch(
  () => props.placeholder,
  (text) => view?.dispatch({ effects: holders.placeholder.reconfigure(placeholderExt(text)) }),
)
watch(
  () => props.disabled,
  (off) => view?.dispatch({ effects: holders.editable.reconfigure(EditorView.editable.of(!off)) }),
)

defineExpose({
  focus: () => view?.focus(),
  /** The caret, and the end of the selection if there is one. */
  selection: () => ({ from: view?.state.selection.main.from ?? 0, to: view?.state.selection.main.to ?? 0 }),
  setSelection(at: number) {
    view?.dispatch({ selection: { anchor: Math.min(at, view.state.doc.length) }, scrollIntoView: true })
  },
  /**
   * Put `text` in the styled range `id` (made at the caret if it isn't there yet), outside Undo.
   * The range follows the person's edits and is dropped if they type inside it.
   */
  setStyled(id: string, text: string, style: RangeStyle) {
    if (!view) return
    view.dispatch(replaceRange(view.state, id, text, style, view.state.selection.main.head))
  },
  /** Stop styling the range `id`; its text stays as ordinary text. Returns where it was. */
  clearStyled(id: string) {
    if (!view) return null
    const was = rangeOf(view.state, id)
    view.dispatch(forgetRange(id))
    return was ? { from: was.from, to: was.to } : null
  },
  /** Replace the text as one edit (so Undo takes it back) and put the caret at `caret`. */
  replace(text: string, caret: number) {
    if (!view) return
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      selection: { anchor: caret },
      scrollIntoView: true,
      userEvent: 'input',
    })
  },
})
</script>

<template>
  <div ref="host" class="composer-input" :data-cursor="prefs.composerCursor.get()" data-tk-part="chat.input" data-testid="composer-input" />
</template>

<style scoped>
.composer-input { width: 100%; min-width: 0; cursor: text; }
.composer-input :deep(.cm-selectionBackground) { background: var(--tk-selection) !important; }
/* Nothing blinks beside the placeholder of an empty box. */
.composer-input :deep(.cm-editor:has(.cm-placeholder) .cm-cursor) { display: none !important; }
/* Cursor styles (Settings > Chat > Message box cursor). Blink is CodeMirror's own. */
.composer-input[data-cursor='pulse'] :deep(.cm-cursorLayer) { animation-duration: 1s !important; animation-timing-function: steps(2) !important; }
.composer-input[data-cursor='smooth'] :deep(.cm-cursorLayer) { animation-timing-function: ease-in-out !important; }
.composer-input[data-cursor='steady'] :deep(.cm-cursorLayer) { animation-name: none !important; }
.composer-input[data-cursor='off'] :deep(.cm-cursor) { display: none !important; }
</style>
