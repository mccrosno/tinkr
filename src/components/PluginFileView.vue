<script setup lang="ts">
// A plugin's view of the file in front (`api.editor.registerViewer`). One per viewer and
// file: EditorPanel.vue keys it, so switching either builds it again.
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { FileViewerEntry } from '../stores/editorExtras'
import type { Tab } from '../stores/editor'
import { useWorkspace } from '../stores/workspace'
import { samePath } from '../workspace/fs'

const props = defineProps<{ viewer: FileViewerEntry; tab: Tab }>()
const el = ref<HTMLElement>()
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((listener) => listener())
let cleanup: (() => void) | undefined
let stopWatching: (() => void) | undefined

// The text as the editor has it (typing, Claude's edits, a reload from disk).
watch([() => props.tab.text, () => props.tab.revision], changed)

onMounted(() => {
  // A file the editor can't hold has no text to watch: go by the folder's watcher.
  if (props.tab.unsupported) {
    stopWatching = useWorkspace().onFilesChanged((paths) => void (paths.some((p) => samePath(p, props.tab.path)) && changed()))
  }
  cleanup = props.viewer.mount(el.value!, {
    path: props.tab.path,
    onDidChange(listener) {
      listeners.add(listener)
      return { dispose: () => void listeners.delete(listener) }
    },
  })
})
onBeforeUnmount(() => {
  stopWatching?.()
  listeners.clear()
  cleanup?.()
})
</script>

<template>
  <div ref="el" class="plugin-file-view" data-tk-part="editor.view" :data-tk-slot="viewer.plugin" />
</template>

<style scoped>
.plugin-file-view { position: relative; overflow: auto; min-width: 0; background: var(--tk-bg); }
</style>
