<script setup lang="ts">
// "Install from git" in the Plugins panel: a repository's URL and, optionally, which
// version. The plugin loader asks the user before the new plugin runs.
import { computed, ref } from 'vue'
import { pluginInstaller } from '../plugins/boot'
import { usePlugins } from '../stores/plugins'

const emit = defineEmits<{ close: [] }>()
const plugins = usePlugins()
const url = ref('')
const version = ref('')
const working = ref(false)
const error = ref('')
/** The name of the plugin installed last, to say what happens next. */
const installed = ref('')
const record = computed(() => (installed.value ? plugins.record(installed.value) : undefined))

async function install() {
  const installer = pluginInstaller()
  if (!installer || working.value || !url.value.trim()) return
  working.value = true
  error.value = ''
  installed.value = ''
  try {
    installed.value = await installer.install(url.value, version.value)
    url.value = ''
    version.value = ''
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
    plugins.addLog('tinkr', 'warn', `install failed: ${error.value}`)
  } finally {
    working.value = false
  }
}
</script>

<template>
  <form class="install" data-testid="plugin-install" @submit.prevent="install">
    <div class="row">
      <input v-model="url" class="url" aria-label="Repository URL" placeholder="https://github.com/owner/plugin" spellcheck="false" />
      <input
        v-model="version"
        class="version"
        aria-label="Tag, branch or commit (optional)"
        title="A tag, branch or commit. Left empty, the repository's main branch."
        placeholder="Version (optional)"
        spellcheck="false"
      />
      <span class="tk-confirm">
        <button type="button" class="tk-button" data-action="close-install" @click="emit('close')">Cancel</button>
        <button class="tk-button primary" data-action="install" :disabled="working || !url.trim() || !plugins.dir">{{ working ? 'Installing…' : 'Install' }}</button>
      </span>
    </div>
    <p class="hint">Plugins are trusted code, so only install ones you trust. Tinkr asks before running it.</p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="record" role="status">
      Installed "{{ record.name }}".
      <template v-if="record.state === 'disabled' || record.state === 'awaiting-approval' || record.state === 'paused'">It runs once you turn it on.</template>
      <template v-else-if="record.state === 'blocked'">It isn't running yet: it {{ record.error }}.</template>
    </p>
  </form>
</template>

<style scoped>
.row { display: flex; flex-wrap: wrap; gap: 6px; }
input { min-width: 0; padding: 4px 8px; background: var(--tk-surface); color: var(--tk-text); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); }
input:focus { border-color: var(--tk-accent); outline: none; }
.url { flex: 3 1 220px; }
.version { flex: 1 1 110px; }
p { margin: 6px 0 0; overflow-wrap: anywhere; }
.hint { color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.error { color: var(--tk-danger); white-space: pre-wrap; }
</style>
