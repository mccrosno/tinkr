<script setup lang="ts">
// The Plugins panel: every plugin, built-in or on disk, with its state. Plugins on disk
// can be turned on or off, reloaded, deleted, opened in the file manager, and (if
// broken) handed to Claude to fix. New ones can be asked of Claude or installed from git; those can be updated.
import { computed, ref } from 'vue'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { answerTask, backgroundRuns, declaredTasks, taskStatus } from '../plugins/backgroundTasks'
import { pluginInstaller, pluginLoader } from '../plugins/boot'
import { askClaudeToCreate, askClaudeToFix } from '../plugins/chatRequests'
import { declaredDependencies } from '../plugins/dependencies'
import { openPluginFolder } from '../plugins/folder'
import { declaredSettings } from '../plugins/settingsSchema'
import { usePlugins, type PluginRecord } from '../stores/plugins'
import { useSettings } from '../stores/settings'
import { joinPath } from '../workspace/fs'
import PluginFromGit from './PluginFromGit.vue'
import PluginInstall from './PluginInstall.vue'

const plugins = usePlugins()

const onDisk = computed(() => plugins.plugins.filter((p) => !p.builtIn))
const builtIn = computed(() => plugins.plugins.filter((p) => p.builtIn))

const STATE: Record<PluginRecord['state'], string> = {
  loading: 'Loading…',
  active: 'On',
  error: 'Error',
  disabled: 'Off',
  'awaiting-approval': 'Waiting for your OK',
  paused: 'Off (safe mode)',
  blocked: 'Waiting for a plugin',
}

/** States with a "Turn on" button. */
const isOff = (state: PluginRecord['state']) => state === 'disabled' || state === 'awaiting-approval' || state === 'paused'

const tasksOf = (p: PluginRecord) => declaredTasks(p.manifest).tasks
const runsOf = (name: string) => backgroundRuns.filter((r) => r.plugin === name)

/** "a, b 1.2.0 or newer": the required or the optional plugins this one lists. */
const dependenciesOf = (p: PluginRecord, optional: boolean) =>
  declaredDependencies(p.manifest)
    .dependencies.filter((d) => d.optional === optional)
    .map((d) => (d.minVersion ? `${d.name} ${d.minVersion} or newer` : d.name))
    .join(', ')

/** The plugins that can't run without this one, to say so before it's deleted. */
const neededBy = (name: string) =>
  onDisk.value
    .filter((p) => declaredDependencies(p.manifest).dependencies.some((d) => d.name === name && !d.optional))
    .map((p) => p.manifest.displayName ?? p.name)
    .join(', ')

const showSettings = (name: string) => void plugins.executeCommand('view.pluginSettings', name).catch(() => {}) // logged to the Console

/** The plugin whose "Delete" is waiting for a yes. */
const asking = ref<string | null>(null)
const deleting = ref(false)
const deleteError = ref('')

function ask(name: string) {
  asking.value = asking.value === name ? null : name
  deleteError.value = ''
}

async function remove(name: string) {
  const installer = pluginInstaller()
  if (!installer || deleting.value) return
  deleting.value = true
  deleteError.value = ''
  try {
    await installer.uninstall(name)
    asking.value = null
  } catch (e) {
    deleteError.value = e instanceof Error ? e.message : String(e)
    plugins.addLog(name, 'warn', `deleting failed: ${deleteError.value}`)
  } finally {
    deleting.value = false
  }
}

function openFolder() {
  const dir = plugins.dir
  if (dir) revealItemInDir(dir).catch((e) => plugins.addLog('tinkr', 'error', `couldn't open ${dir}: ${String(e)}`))
}
</script>

<template>
  <section class="plugins" data-testid="plugins-panel">
    <header class="bar">
      <span class="hint">Plugins live in <code>{{ plugins.dir ?? '~/.config/tinkr/plugins' }}</code> and reload when their files change.</span>
      <button class="tk-button" @click="openFolder">Open folder</button>
      <button class="tk-button primary" :disabled="!plugins.dir" @click="askClaudeToCreate()">New plugin with Claude</button>
    </header>
    <div class="scroll">
      <h2>Install from git</h2>
      <PluginInstall />
      <h2>Installed</h2>
      <p v-if="!onDisk.length" class="empty">
        None yet. Ask Claude for a new panel, command or theme, and it writes the plugin. Or install one from git.
      </p>
      <ul>
        <li v-for="p in onDisk" :key="p.name" :class="p.state" :data-plugin="p.name">
          <div class="head">
            <strong>{{ p.manifest.displayName ?? p.name }}</strong>
            <span v-if="p.manifest.version" class="version">{{ p.manifest.version }}</span>
            <span class="state">{{ STATE[p.state] }}</span>
            <div class="tools">
              <button v-if="declaredSettings(p.manifest).settings.length" class="tk-button" data-testid="plugin-settings-button" @click="showSettings(p.name)">Settings</button>
              <button
                class="tk-button"
                :disabled="p.state === 'loading'"
                :aria-pressed="!isOff(p.state)"
                @click="pluginLoader()?.setEnabled(p.name, isOff(p.state))"
              >
                {{ isOff(p.state) ? 'Turn on' : 'Turn off' }}
              </button>
              <button class="tk-button" :disabled="p.state === 'disabled' || p.state === 'paused' || p.state === 'loading'" @click="pluginLoader()?.reload(p.name)">Reload</button>
              <button class="tk-button" data-action="open-folder" :title="plugins.dir ? joinPath(plugins.dir, p.name) : undefined" @click="openPluginFolder(p.name)">Open folder</button>
              <button class="tk-button" :disabled="p.state === 'loading' || deleting" data-action="remove" :aria-expanded="asking === p.name" @click="ask(p.name)">Delete</button>
            </div>
          </div>
          <div v-if="asking === p.name" class="confirm">
            <p>
              Delete this plugin? Its folder and settings are removed, and this can't be undone.
              {{ useSettings().source(p.name) ? 'Changes made to it on this computer are lost.' : 'This may be the only copy.' }}
              <template v-if="neededBy(p.name)">These plugins need it and will stop: {{ neededBy(p.name) }}.</template>
            </p>
            <div class="actions">
              <button class="tk-button primary" :disabled="deleting" data-action="confirm-remove" @click="remove(p.name)">{{ deleting ? 'Deleting…' : 'Delete it' }}</button>
              <button class="tk-button" :disabled="deleting" @click="asking = null">Cancel</button>
            </div>
            <p v-if="deleteError" class="failed" role="alert">{{ deleteError }}</p>
          </div>
          <p v-if="p.manifest.description" class="desc">{{ p.manifest.description }}</p>
          <p v-if="p.manifest.permissions?.length" class="perms">Can use: {{ p.manifest.permissions.join(', ') }}</p>
          <p v-if="dependenciesOf(p, false)" class="perms">Needs: {{ dependenciesOf(p, false) }}</p>
          <p v-if="dependenciesOf(p, true)" class="perms">Works with: {{ dependenciesOf(p, true) }}</p>
          <p v-if="p.state === 'blocked'" class="blocked" role="status">Not running: it {{ p.error }}.</p>
          <ul v-if="tasksOf(p).length || runsOf(p.name).length" class="tasks">
            <li v-for="t in tasksOf(p)" :key="t.id" class="task">
              <span class="label" :title="t.description">Background task: {{ t.title }}</span>
              <span class="state">{{ taskStatus(p.name, t) === 'allowed' ? 'Allowed' : 'Not allowed' }}</span>
              <button class="tk-button" data-action="background-task" @click="answerTask(p.name, t, taskStatus(p.name, t) !== 'allowed')">
                {{ taskStatus(p.name, t) === 'allowed' ? "Don't allow" : 'Allow' }}
              </button>
            </li>
            <li v-for="r in runsOf(p.name)" :key="r.key" class="task">
              <span class="label">{{ r.queued ? 'Waiting' : 'Running' }}: {{ r.title }} ({{ r.about }})</span>
              <button class="tk-button" data-action="stop-run" @click="r.stop()">Stop</button>
            </li>
          </ul>
          <div v-if="p.state === 'error'" class="error">
            <pre>{{ p.error }}</pre>
            <button class="tk-button" @click="askClaudeToFix(p.name, p.error ?? '')">Ask Claude to fix</button>
          </div>
          <PluginFromGit :name="p.name" />
        </li>
      </ul>
      <h2>Built in</h2>
      <ul class="builtin">
        <li v-for="p in builtIn" :key="p.name">
          <div class="head">
            <span>{{ p.manifest.displayName ?? p.name }}</span>
            <span class="state">{{ STATE[p.state] }}</span>
          </div>
        </li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.plugins { flex: 1; min-height: 0; display: flex; flex-direction: column; font-size: 13px; }
.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 6px 10px; border-bottom: 1px solid var(--tk-border); }
/* In a narrow card the buttons move below, rather than squeezing the text into a column. */
.hint { flex: 1 1 220px; color: var(--tk-text-muted); font-size: 12px; overflow-wrap: anywhere; }
.scroll { flex: 1; min-height: 0; overflow: auto; padding: 4px 12px 12px; }
h2 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--tk-text-muted); margin: 12px 0 6px; }
ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
li { border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); padding: 8px 10px; }
li.error { border-color: var(--tk-danger); }
.builtin li { padding: 4px 10px; }
.head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.version, .state { color: var(--tk-text-muted); font-size: 12px; }
li.active .state { color: var(--tk-ok); }
li.error .state { color: var(--tk-danger); }
/* The buttons keep together: beside the name, or on their own lines below it. */
.tools { display: flex; flex-wrap: wrap; gap: 6px; margin-left: auto; }
.tasks { margin-top: 6px; gap: 4px; }
.tasks li { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; border: 0; padding: 0; }
.tasks .label { flex: 1 1 160px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text-muted); }
.desc, .perms { margin: 4px 0 0; color: var(--tk-text-muted); }
.blocked { margin: 4px 0 0; overflow-wrap: anywhere; }
.error { margin-top: 6px; display: flex; flex-direction: column; align-items: flex-start; gap: 6px; }
.error pre { margin: 0; max-width: 100%; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--tk-danger); font-size: 12px; }
.confirm { margin-top: 6px; display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; border: 1px solid var(--tk-accent); border-radius: var(--tk-radius-sm); }
.confirm p { margin: 0; overflow-wrap: anywhere; }
.actions { display: flex; flex-wrap: wrap; gap: 6px; }
.failed { color: var(--tk-danger); }
.empty { color: var(--tk-text-muted); }
code { font-family: var(--tk-font-mono); font-size: 12px; }
</style>
