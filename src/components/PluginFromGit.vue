<script setup lang="ts">
// For a plugin installed from git: where it came from, and updating it (after showing
// what would change).
import { computed, ref } from 'vue'
import { UI_ICONS } from '../builtins/icons'
import { pluginInstaller } from '../plugins/boot'
import { shortHash, type Version } from '../plugins/git'
import type { PluginInstaller, UpdatePlan } from '../plugins/installer'
import { usePlugins } from '../stores/plugins'
import { useSettings } from '../stores/settings'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ name: string }>()
const plugins = usePlugins()
const source = computed(() => useSettings().source(props.name))

const label = (v: Version) => (v.refType === 'commit' ? `commit ${shortHash(v.commit)}` : `${v.refType} ${v.ref} (${shortHash(v.commit)})`)

/** What's on screen under the source line. */
const step = ref<'idle' | 'version'>('idle')
const wanted = ref('')
const plan = ref<UpdatePlan | null>(null)
const working = ref('')
const error = ref('')

/** Run one installer action, showing that it's running and why it failed. */
async function run(what: string, action: (installer: PluginInstaller) => Promise<void>) {
  const installer = pluginInstaller()
  if (!installer || working.value) return
  working.value = what
  error.value = ''
  try {
    await action(installer)
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
    plugins.addLog(props.name, 'warn', `${what.toLowerCase()} failed: ${error.value}`)
  } finally {
    working.value = ''
  }
}

function check(version = '') {
  plan.value = null
  step.value = 'idle'
  return run('Checking', async (installer) => {
    plan.value = await installer.check(props.name, version)
  })
}

function update() {
  const accepted = plan.value
  if (!accepted || accepted.upToDate) return
  return run('Updating', async (installer) => {
    await installer.update(accepted)
    plan.value = null
  })
}

function chooseVersion() {
  step.value = step.value === 'version' ? 'idle' : 'version'
  plan.value = null
  error.value = ''
}
</script>

<template>
  <div v-if="source" class="git">
    <div class="source">
      <p class="from">From <code>{{ source.url }}</code>, {{ label(source) }}</p>
      <button type="button" class="tk-icon-button" :disabled="!!working" data-action="check" title="Check for update" aria-label="Check for update" @click="check()">
        <AppIcon :icon="{ path: UI_ICONS.refresh }" :size="16" />
      </button>
      <button type="button" class="tk-icon-button" :disabled="!!working" data-action="version" :aria-expanded="step === 'version'" title="Change version" aria-label="Change version" @click="chooseVersion()">
        <AppIcon :icon="{ path: UI_ICONS.tag }" :size="16" />
      </button>
    </div>
    <p v-if="working" class="muted" role="status">{{ working }}…</p>

    <form v-if="step === 'version'" class="actions" @submit.prevent="wanted.trim() && check(wanted)">
      <input v-model="wanted" aria-label="Tag, branch or commit" placeholder="Tag, branch or commit" spellcheck="false" />
      <span class="tk-actions"><button class="tk-button primary" :disabled="!!working || !wanted.trim()" title="Show changes">Show</button></span>
    </form>

    <p v-if="plan?.upToDate" class="muted" role="status">Up to date: {{ label(plan.to) }}.</p>
    <div v-else-if="plan" class="confirm" data-testid="update-plan">
      <p><strong>Update to {{ label(plan.to) }}?</strong></p>
      <p v-if="plan.dropped" class="warn">This goes back: {{ plan.dropped }} installed commit(s) aren't in that version.</p>
      <pre v-if="plan.commits.length">{{ plan.commits.join('\n') }}</pre>
      <p class="muted">Files that change:</p>
      <pre>{{ plan.files.join('\n') || 'none' }}</pre>
      <p v-if="plan.newPermissions.length" class="warn">It will also ask for: {{ plan.newPermissions.join(', ') }}.</p>
      <p class="muted">If the plugin is on, the new code runs as soon as you update.</p>
      <div class="tk-confirm">
        <button type="button" class="tk-button" data-action="cancel-update" @click="plan = null">Cancel</button>
        <button type="button" class="tk-button primary" :disabled="!!working" data-action="update" @click="update()">Update</button>
      </div>
    </div>

    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.git { margin-top: 6px; display: flex; flex-direction: column; gap: 6px; font-size: calc(12px * var(--tk-text-scale)); }
.source { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; }
.source .from { flex: 1 1 90px; min-width: 0; }
p { margin: 0; overflow-wrap: anywhere; }
.from, .muted { color: var(--tk-text-muted); }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
input { flex: 1 1 160px; min-width: 0; padding: 4px 8px; background: var(--tk-surface); color: var(--tk-text); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); }
input:focus { border-color: var(--tk-accent); outline: none; }
.confirm { display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; border: 1px solid var(--tk-accent); border-radius: var(--tk-radius-sm); }
pre { margin: 0; padding: 6px 8px; background: var(--tk-code-bg); border-radius: var(--tk-radius-sm); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 160px; overflow-y: auto; font-size: calc(12px * var(--tk-text-scale)); }
.warn { color: var(--tk-danger); }
.error { color: var(--tk-danger); white-space: pre-wrap; }
code { font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); }
</style>
