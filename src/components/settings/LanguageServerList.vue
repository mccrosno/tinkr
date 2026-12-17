<script setup lang="ts">
// The language servers that are running now: which, for which folder, how they are doing, and a way to start one again that gave up.
import { computed } from 'vue'
import { lspManager, serverStates } from '../../editor/lsp/service'
import { baseName } from '../../workspace/fs'

const rows = computed(() => serverStates.value.map((s) => ({ ...s, folder: s.root ? baseName(s.root) : 'no folder' })))
const tone = (status: string) => (status === 'ready' ? 'ok' : status === 'failed' ? 'bad' : 'wait')
const restart = (key: string) => lspManager()?.restart(key)
</script>

<template>
  <div class="servers" data-testid="language-server-list" data-tk-part="settings.servers">
    <p v-if="!rows.length" class="none">No language server is running. One starts when you open a file it serves.</p>
    <ul v-else>
      <li v-for="s in rows" :key="s.key" :title="s.problem ?? undefined">
        <span class="dot" :class="tone(s.status)" />
        <span class="name">{{ s.name }}</span>
        <span class="where">{{ s.folder }} · {{ s.documents }} {{ s.documents === 1 ? 'file' : 'files' }}</span>
        <span class="state">{{ s.status }}</span>
        <button v-if="s.status === 'failed' || s.status === 'stopped'" type="button" class="tk-button" @click="restart(s.key)">Restart</button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.servers { padding: 6px 0; }
ul { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; }
li { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-width: 0; }
.dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--tk-text-muted); }
.dot.ok { background: var(--tk-ok); }
.dot.bad { background: var(--tk-danger); }
.dot.wait { background: var(--tk-warn); }
.name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.where, .state, .none { color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.where { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.state { margin-left: auto; }
</style>
