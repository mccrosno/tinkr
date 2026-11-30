<script setup lang="ts">
// For a plugin installed from git: where it came from, updating it (after showing what
// would change) and removing it.
import { computed, ref } from 'vue'
import { pluginInstaller } from '../plugins/boot'
import { shortHash, type Version } from '../plugins/git'
import type { PluginInstaller, UpdatePlan } from '../plugins/installer'
import { usePlugins } from '../stores/plugins'
import { useSettings } from '../stores/settings'

const props = defineProps<{ name: string }>()
const plugins = usePlugins()
const source = computed(() => useSettings().source(props.name))

const label = (v: Version) => (v.refType === 'commit' ? `commit ${shortHash(v.commit)}` : `${v.refType} ${v.ref} (${shortHash(v.commit)})`)

/** What's on screen under the buttons. */
const step = ref<'idle' | 'version' | 'remove'>('idle')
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

function open(next: 'version' | 'remove') {
  step.value = step.value === next ? 'idle' : next
  plan.value = null
  error.value = ''
}

const remove = () => run('Removing', (installer) => installer.uninstall(props.name))
</script>

<template>
  <div v-if="source" class="git">
    <p class="from">From <code>{{ source.url }}</code>, {{ label(source) }}</p>
    <div class="actions">
      <button class="tk-button" :disabled="!!working" data-action="check" @click="check()">Check for update</button>
      <button class="tk-button" :disabled="!!working" data-action="version" :aria-expanded="step === 'version'" @click="open('version')">Change version</button>
      <button class="tk-button" :disabled="!!working" data-action="remove" :aria-expanded="step === 'remove'" @click="open('remove')">Remove</button>
      <span v-if="working" class="muted" role="status">{{ working }}…</span>
    </div>

    <form v-if="step === 'version'" class="actions" @submit.prevent="wanted.trim() && check(wanted)">
      <input v-model="wanted" aria-label="Tag, branch or commit" placeholder="Tag, branch or commit" spellcheck="false" />
      <button class="tk-button" :disabled="!!working || !wanted.trim()">Show changes</button>
    </form>

    <div v-if="step === 'remove'" class="confirm">
      <p>Remove this plugin? Its folder, including any changes made to it here, and its settings are deleted.</p>
      <div class="actions">
        <button class="tk-button primary" :disabled="!!working" data-action="confirm-remove" @click="remove()">Remove it</button>
        <button class="tk-button" @click="step = 'idle'">Cancel</button>
      </div>
    </div>

    <p v-if="plan?.upToDate" class="muted" role="status">Up to date: {{ label(plan.to) }}.</p>
    <div v-else-if="plan" class="confirm" data-testid="update-plan">
      <p><strong>Update to {{ label(plan.to) }}?</strong></p>
      <p v-if="plan.dropped" class="warn">This goes back: {{ plan.dropped }} installed commit(s) aren't in that version.</p>
      <pre v-if="plan.commits.length">{{ plan.commits.join('\n') }}</pre>
      <p class="muted">Files that change:</p>
      <pre>{{ plan.files.join('\n') || 'none' }}</pre>
      <p v-if="plan.newPrograms.length" class="warn">It will also ask to run: {{ plan.newPrograms.join(', ') }}.</p>
      <p class="muted">If the plugin is on, the new code runs as soon as you update.</p>
      <div class="actions">
        <button class="tk-button primary" :disabled="!!working" data-action="update" @click="update()">Update</button>
        <button class="tk-button" @click="plan = null">Cancel</button>
      </div>
    </div>

    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.git { margin-top: 6px; display: flex; flex-direction: column; gap: 6px; }
p { margin: 0; overflow-wrap: anywhere; }
.from, .muted { color: var(--tk-text-muted); }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
input { flex: 1 1 160px; min-width: 0; padding: 4px 8px; background: var(--tk-surface); color: var(--tk-text); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); }
input:focus { border-color: var(--tk-accent); outline: none; }
.confirm { display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; border: 1px solid var(--tk-accent); border-radius: var(--tk-radius-sm); }
pre { margin: 0; padding: 6px 8px; background: var(--tk-code-bg); border-radius: var(--tk-radius-sm); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 160px; overflow-y: auto; font-size: 12px; }
.warn { color: var(--tk-danger); }
.error { color: var(--tk-danger); white-space: pre-wrap; }
code { font-family: var(--tk-font-mono); font-size: 12px; }
</style>
