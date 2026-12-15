<script setup lang="ts">
// The Editor panel: the sides of the editor, each with its open files as tabs and the
// editor itself (with Claude's changes shown as diffs for review).
import EditorSplit from './EditorSplit.vue'
</script>

<template>
  <section class="editor-panel" data-testid="editor-panel" data-tk-part="editor">
    <EditorSplit />
  </section>
</template>

<style scoped>
.editor-panel { flex: 1; min-height: 0; display: flex; flex-direction: column; }
</style>
