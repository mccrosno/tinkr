<script setup lang="ts">
// One line for something Claude did: a status dot, the tool's name and what it was used
// on. A file in the project links to the editor. Used alone and inside a folded group.
import { computed } from 'vue'
import { UI_ICONS } from '../builtins/icons'
import AppIcon from './AppIcon.vue'
import { useChat, type ChatMessage } from '../stores/chat'
import { useEditor } from '../stores/editor'
import { useWorkspace } from '../stores/workspace'
import { joinPath } from '../workspace/fs'

const props = defineProps<{ message: ChatMessage }>()
const editor = useEditor()
const ws = useWorkspace()

const chat = useChat()
/** A command or sub-agent the turn is waiting for can be left to run by itself. */
const canBackground = computed(() => {
  const t = props.message.tool
  return !!t && t.status === 'running' && ['Bash', 'PowerShell', 'Agent', 'Task'].includes(t.name) && chat.messages.some((m) => m.id === props.message.id)
})

const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])

/** Tool calls on project files link to the file (the summary is its relative path). */
const file = computed(() => {
  const t = props.message.tool
  // Absolute summaries are files outside the project; those don't get a link.
  if (!t || !ws.root || !(EDIT_TOOLS.has(t.name) || t.name === 'Read') || !t.summary || /^([a-zA-Z]:|[\\/])/.test(t.summary)) return null
  return joinPath(ws.root, ws.root.includes('\\') ? t.summary.replaceAll('/', '\\') : t.summary)
})
</script>

<template>
  <div
    v-if="message.tool"
    class="tool"
    :class="message.tool.status"
    :data-tool="message.tool.name"
    data-tk-part="chat.tool"
    :data-tk-state="message.tool.status"
  >
    <span class="status" aria-hidden="true" />
    <!-- Tinkr's own tools without the "mcp__tinkr__" Claude Code puts on them. -->
    <span class="name">{{ message.tool.name.replace(/^mcp__tinkr__/, '') }}</span>
    <button v-if="file" class="summary link" :title="file" @click="editor.open(file!)">{{ message.tool.summary }}</button>
    <span v-else class="summary">{{ message.tool.summary }}</span>
    <button v-if="canBackground" type="button" class="tk-icon-button background" data-tk-part="chat.tool.background" title="Run in the background&#10;Claude carries on without waiting for it, and is told when it finishes" aria-label="Run in the background" @click="chat.backgroundTool(message.tool.id)">
      <AppIcon :icon="{ path: UI_ICONS.background }" :size="14" />
    </button>
  </div>
</template>

<style scoped>
.tool { display: flex; align-items: center; gap: 8px; font-size: calc(12.5px * var(--tk-text-scale)); color: var(--tk-text-muted); min-width: 0; }
.tool .status { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--tk-text-muted); }
.tool.running .status { background: var(--tk-accent); animation: pulse calc(1s * var(--tk-motion-loop)) ease-in-out infinite alternate; }
.tool.done .status { background: var(--tk-ok); }
.tool.error .status { background: var(--tk-danger); }
.tool .name { color: var(--tk-text); flex: none; }
.tool .summary { font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0; }
.background { min-width: 22px; height: 18px; }
.tool .link { border: 0; padding: 0; background: none; color: inherit; text-align: left; }
.tool .link:hover { color: var(--tk-accent); text-decoration: underline; }
@keyframes pulse { to { opacity: 0.3; } }
@media (prefers-reduced-motion: reduce) { .tool.running .status { animation: none; } }
</style>
