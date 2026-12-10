<script setup lang="ts">
// The Markdown file in front of the editor, as a document. It follows the tab's text as it
// is now (unsaved edits and Claude's included) and keeps its place as that changes.
import { computed, nextTick, ref, watch } from 'vue'
import { useEditor } from '../stores/editor'
import { parentOf } from '../workspace/fs'
import MessageBody from './MessageBody.vue'

const editor = useEditor()
const folder = computed(() => (editor.active && !editor.active.untitled ? parentOf(editor.active.path) : ''))

const scroller = ref<HTMLElement>()
/** Where each file was scrolled to, so switching tabs and back keeps the place. */
const places = new Map<string, number>()
function remember() {
  if (editor.activePath && scroller.value) places.set(editor.activePath, scroller.value.scrollTop)
}
watch(
  () => editor.activePath,
  async (path) => {
    await nextTick()
    if (scroller.value) scroller.value.scrollTop = places.get(path ?? '') ?? 0
  },
)
</script>

<template>
  <div ref="scroller" class="markdown-preview" data-tk-part="editor.preview" tabindex="0" @scroll="remember">
    <MessageBody v-if="editor.active" :key="editor.active.path" class="document" :text="editor.active.text" :base="folder" />
  </div>
</template>

<style scoped>
.markdown-preview { overflow: auto; background: var(--tk-bg); }
.document { max-width: 820px; margin: 0 auto; padding: 16px 24px 48px; overflow-wrap: anywhere; line-height: 1.6; }
</style>
