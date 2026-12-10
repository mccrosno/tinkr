<script setup lang="ts">
// A line in the chat saying an agent changed shared memory, with a way to see what it
// wrote. It's its own row, so it stays when the tool calls around it are folded.
import { computed } from 'vue'
import { UI_ICONS } from '../builtins/icons'
import AppIcon from './AppIcon.vue'
import type { Artifact } from '../agent/types'
import { useMemory } from '../stores/memory'
import { usePlugins } from '../stores/plugins'
import { useSettingsView } from '../stores/settingsView'

const props = defineProps<{ artifact: Extract<Artifact, { kind: 'memory' }> }>()

// "Project" in the interface is a chat project; the memory tools' "project" is the open folder.
const scopeLabel = computed(() => ({ global: 'Global', project: 'This folder', 'chat-project': 'Project' })[props.artifact.scope] ?? '')

function view() {
  useMemory().focusOn(props.artifact.memoryId, props.artifact.scope)
  useSettingsView().showSection('Memory')
  void usePlugins().executeCommand('view.settings')
}
</script>

<template>
  <div class="memory-line" role="status" :data-action="artifact.action">
    <span class="text">Memory {{ artifact.action }}: <strong>{{ artifact.title }}</strong></span>
    <span class="scope">{{ scopeLabel }}</span>
    <!-- Settings, Memory doesn't list a chat project's memories: its overview does. -->
    <button v-if="artifact.action !== 'deleted' && artifact.scope !== 'chat-project'" type="button" class="tk-icon-button view" data-testid="memory-view" title="View this memory" aria-label="View this memory" @click="view">
      <AppIcon :icon="{ path: UI_ICONS.open }" :size="14" />
    </button>
  </div>
</template>

<style scoped>
.memory-line { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; min-width: 0; font-size: calc(12.5px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.text { min-width: 0; overflow-wrap: anywhere; }
strong { color: var(--tk-text); font-weight: 600; }
.scope { font-size: calc(11.5px * var(--tk-text-scale)); }
/* Small, so it doesn't make the line taller than its text. */
.view { min-width: 22px; height: 20px; margin-left: -4px; }
</style>
