<script setup lang="ts">
// A line in the chat saying an agent changed shared memory, with a way to see what it
// wrote. It's its own row, so it stays when the tool calls around it are folded.
import type { Artifact } from '../agent/types'
import { useMemory } from '../stores/memory'
import { usePlugins } from '../stores/plugins'
import { useSettingsView } from '../stores/settingsView'

const props = defineProps<{ artifact: Extract<Artifact, { kind: 'memory' }> }>()

function view() {
  useMemory().focusOn(props.artifact.memoryId, props.artifact.scope)
  useSettingsView().showSection('Memory')
  void usePlugins().executeCommand('view.settings')
}
</script>

<template>
  <div class="memory-line" role="status" :data-action="artifact.action">
    <span class="text">Memory {{ artifact.action }}: <strong>{{ artifact.title }}</strong></span>
    <span class="scope">{{ artifact.scope === 'global' ? 'Global' : 'This project' }}</span>
    <button v-if="artifact.action !== 'deleted'" type="button" class="tk-button" data-testid="memory-view" @click="view">View</button>
  </div>
</template>

<style scoped>
.memory-line { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; min-width: 0; font-size: 12.5px; color: var(--tk-text-muted); }
.text { min-width: 0; overflow-wrap: anywhere; }
strong { color: var(--tk-text); font-weight: 600; }
.scope { font-size: 11.5px; }
</style>
