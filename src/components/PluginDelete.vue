<script setup lang="ts">
// "Delete this plugin?", with what would be lost and which plugins would stop.
import { computed, ref } from 'vue'
import { pluginInstaller } from '../plugins/boot'
import { declaredDependencies } from '../plugins/dependencies'
import { usePlugins } from '../stores/plugins'
import { useSettings } from '../stores/settings'

const props = defineProps<{ name: string }>()
const emit = defineEmits<{ close: [] }>()
const plugins = usePlugins()
const deleting = ref(false)
const error = ref('')

/** The plugins that can't run without this one. */
const neededBy = computed(() =>
  plugins.plugins
    .filter((p) => !p.builtIn && declaredDependencies(p.manifest).dependencies.some((d) => d.name === props.name && !d.optional))
    .map((p) => p.manifest.displayName ?? p.name)
    .join(', '),
)

async function remove() {
  const installer = pluginInstaller()
  if (!installer || deleting.value) return
  deleting.value = true
  error.value = ''
  try {
    await installer.uninstall(props.name)
    emit('close')
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
    plugins.addLog(props.name, 'warn', `deleting failed: ${error.value}`)
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <div class="confirm">
    <p>
      Delete this plugin? Its folder and settings are removed, and this can't be undone.
      {{ useSettings().source(name) ? 'Changes made to it on this computer are lost.' : 'This may be the only copy.' }}
      <template v-if="neededBy">These plugins need it and will stop: {{ neededBy }}.</template>
    </p>
    <div class="tk-confirm">
      <button type="button" class="tk-button" :disabled="deleting" data-action="cancel-remove" @click="emit('close')">Cancel</button>
      <button type="button" class="tk-button danger" :disabled="deleting" data-action="confirm-remove" @click="remove">{{ deleting ? 'Deleting…' : 'Delete' }}</button>
    </div>
    <p v-if="error" class="failed" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.confirm { margin-top: 6px; display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; border: 1px solid var(--tk-accent); border-radius: var(--tk-radius-sm); }
.confirm p { margin: 0; overflow-wrap: anywhere; font-size: calc(12px * var(--tk-text-scale)); }
.failed { color: var(--tk-danger); font-size: calc(12px * var(--tk-text-scale)); }
</style>
