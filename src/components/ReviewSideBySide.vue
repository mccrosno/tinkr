<script setup lang="ts">
// A file Claude changed, shown as two columns: before on the left, now on the right.
// Accept and Reject on each change report back to the pane that owns the review.
import { goToNextChunk, goToPreviousChunk } from '@codemirror/merge'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { prefs } from '../app/preferences'
import { loadLanguage } from '../editor/languages'
import { editorPreferences } from '../editor/settings'
import { createSideBySide, type SideBySide } from '../editor/sideBySide'
import { useAppearance } from '../stores/appearance'

const props = defineProps<{
  /** The file's name, for its language. */
  name: string
  /** The text from before Claude's edits ("" for a new file). */
  baseline: string
  /** The file now. */
  text: string
}>()
const emit = defineEmits<{
  accept: [baseline: string]
  reject: [text: string]
  changes: [info: { count: number; index: number }]
}>()

const host = ref<HTMLElement>()
let side: SideBySide | null = null

function applyPreferences() {
  if (!side) return
  const effect = side.preferences.reconfigure(editorPreferences())
  side.view.a.dispatch({ effects: effect })
  side.view.b.dispatch({ effects: effect })
}

async function applyLanguage(name: string) {
  const lang = await loadLanguage(name)
  if (!side || !lang) return
  const effect = side.language.reconfigure(lang)
  side.view.a.dispatch({ effects: effect })
  side.view.b.dispatch({ effects: effect })
}

onMounted(() => {
  side = createSideBySide(host.value!, props.baseline, props.text, [], {
    accept: (baseline) => emit('accept', baseline),
    reject: (text) => emit('reject', text),
    changes: (info) => emit('changes', info),
  })
  applyPreferences()
  void applyLanguage(props.name)
})
onBeforeUnmount(() => side?.destroy())

watch(() => props.baseline, (t) => side?.setBaseline(t))
watch(() => props.text, (t) => side?.setText(t))
watch(() => props.name, (n) => void applyLanguage(n))
watch(() => [prefs.editorFontSize.get(), prefs.indentSize.get(), prefs.wordWrap.get()].join(), applyPreferences)
// A theme or plugin may change the font: CodeMirror has to measure its text again.
watch(() => useAppearance().revision, () => {
  side?.view.a.requestMeasure()
  side?.view.b.requestMeasure()
})

defineExpose({
  next: () => side && goToNextChunk(side.view.b),
  previous: () => side && goToPreviousChunk(side.view.b),
})
</script>

<template>
  <div class="side" data-testid="review-side-by-side">
    <div class="heads"><span>Before Claude</span><span>Now</span></div>
    <div ref="host" class="body" />
  </div>
</template>

<style scoped>
.side { display: flex; flex: 1; flex-direction: column; min-height: 0; }
.heads { display: flex; flex: none; border-bottom: 1px solid var(--tk-border); background: var(--tk-surface); color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.heads span { flex: 1; min-width: 0; padding: 4px 12px; }
.heads span + span { border-left: 1px solid var(--tk-border); }
.body { flex: 1; min-height: 0; }
.body :deep(.cm-mergeView) { height: 100%; overflow: auto; }
.body :deep(.cm-mergeViewEditor) { min-width: 0; }
.body :deep(.cm-mergeViewEditors) { min-height: 100%; }
.body :deep(.cm-mergeViewEditor + .cm-mergeViewEditor) { border-left: 1px solid var(--tk-border); }
</style>
