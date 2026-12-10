<script setup lang="ts">
// The Editor panel: open files as tabs, and the editor itself (with Claude's changes
// shown as diffs for review).
import { markdownPreview } from '../editor/markdownPreview'
import { useEditor } from '../stores/editor'
import EditorPane from './EditorPane.vue'
import EditorTabs from './EditorTabs.vue'
import MarkdownPreview from './MarkdownPreview.vue'

const editor = useEditor()
</script>

<template>
  <section class="editor-panel" data-testid="editor-panel" data-tk-part="editor">
    <EditorTabs @hide="editor.panelOpen = false" />
    <p v-if="editor.lastError" class="error" role="alert">{{ editor.lastError }}</p>
    <!-- The text view stays mounted behind the preview, with its undo history and place. -->
    <EditorPane v-show="!markdownPreview().showing" class="editor" />
    <MarkdownPreview v-if="markdownPreview().showing" class="editor" />
  </section>
</template>

<style scoped>
.editor-panel { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.editor { flex: 1; min-height: 0; }
.error { margin: 0; padding: 6px 12px; color: var(--tk-danger); background: var(--tk-danger-bg); font-size: 13px; }
</style>
