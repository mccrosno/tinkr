<script setup lang="ts">
// The Plugins panel: every plugin, built-in or on disk, with its state (themes are in the
// Appearance panel instead). Plugins on disk
// can be turned on or off, reloaded, deleted, opened in the file manager, and (if
// broken) handed to Claude to fix. New ones can be asked of Claude or installed from git; those can be updated.
import { computed, ref } from 'vue'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { answerTask, backgroundRuns, declaredTasks, taskStatus } from '../plugins/backgroundTasks'
import { pluginLoader } from '../plugins/boot'
import { askClaudeToCreate, askClaudeToFix } from '../plugins/chatRequests'
import { declaredDependencies } from '../plugins/dependencies'
import { pluginMenuItems } from '../plugins/menu'
import { isThemePlugin } from '../plugins/themePlugins'
import { usePlugins, type PluginRecord } from '../stores/plugins'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'
import PluginDelete from './PluginDelete.vue'
import PluginFromGit from './PluginFromGit.vue'
import PluginInstall from './PluginInstall.vue'

const plugins = usePlugins()

const isTheme = (p: PluginRecord) => isThemePlugin(p, plugins.themes, plugins.panels.values())
const onDisk = computed(() => plugins.plugins.filter((p) => !p.builtIn && !isTheme(p)))
const hasThemePlugins = computed(() => plugins.plugins.some(isTheme))
// The built-in "themes" plugin is left out too: what it adds is in Appearance.
const builtIn = computed(() => plugins.plugins.filter((p) => p.builtIn && p.name !== 'themes'))
const showAppearance = () => void plugins.executeCommand('view.appearance').catch(() => {}) // logged to the Console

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

/** The plugin whose "Delete" is waiting for a yes. */
const asking = ref<string | null>(null)

// Search and filter. "On" means switched on, even if it has an error or is waiting.
const search = ref('')
const filter = ref<'all' | 'on' | 'off'>('all')
const FILTERS = [
  { value: 'all', label: 'All', has: () => true },
  { value: 'on', label: 'On', has: (p: PluginRecord) => !isOff(p.state) },
  { value: 'off', label: 'Off', has: (p: PluginRecord) => isOff(p.state) },
] as const

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  const wanted = FILTERS.find((f) => f.value === filter.value)!
  return onDisk.value.filter((p) => wanted.has(p) && (!q || `${p.manifest.displayName ?? ''} ${p.name} ${p.manifest.description ?? ''}`.toLowerCase().includes(q)))
})

const showInstallForm = ref(false)

/**
 * Turn a plugin on or off from its switch. The click is cancelled so that the switch only
 * moves if the plugin really changes; but a cancelled click makes the browser put the box
 * back as it was once the click is over, which can undo what was just drawn from the plugin's
 * state. So the box is set from the state again after that, and when the change is done.
 */
async function flip(name: string, event: MouseEvent) {
  const box = event.currentTarget as HTMLInputElement
  const show = () => {
    const now = plugins.plugins.find((p) => p.name === name)
    if (now) box.checked = !isOff(now.state)
  }
  const wanted = plugins.plugins.find((p) => p.name === name)
  if (!wanted) return
  const done = pluginLoader()?.setEnabled(name, isOff(wanted.state))
  setTimeout(show, 0)
  await done
  show()
}

/** The plugin whose ··· menu is open, and where. */
const menu = ref<{ name: string; x: number; y: number; anchor: HTMLElement } | null>(null)

function toggleMenu(name: string, event: MouseEvent) {
  const anchor = event.currentTarget as HTMLElement
  const r = anchor.getBoundingClientRect()
  menu.value = menu.value?.name === name ? null : { name, x: r.left, y: r.bottom + 4, anchor }
}

const menuItems = computed<MenuItem[]>(() => {
  const p = onDisk.value.find((x) => x.name === menu.value?.name)
  return p ? pluginMenuItems(p, () => (asking.value = asking.value === p.name ? null : p.name)) : []
})

function openPluginsFolder() {
  const dir = plugins.dir
  if (dir) revealItemInDir(dir).catch((e) => plugins.addLog('tinkr', 'error', `couldn't open ${dir}: ${String(e)}`))
}
</script>

<template>
  <section class="plugins" data-testid="plugins-panel">
    <header class="bar">
      <input v-model="search" class="tk-input search" type="search" placeholder="Search plugins" aria-label="Search plugins" />
      <span class="filters">
        <button v-for="f in FILTERS" :key="f.value" type="button" class="tk-chip" :aria-pressed="filter === f.value" @click="filter = f.value">{{ f.label }} {{ onDisk.filter(f.has).length }}</button>
      </span>
      <span class="spacer" />
      <button class="tk-button" :title="`Plugins live in ${plugins.dir ?? '~/.config/tinkr/plugins'} and reload when their files change.`" @click="openPluginsFolder">Plugins folder</button>
      <button class="tk-button" data-action="install-git" :aria-expanded="showInstallForm" @click="showInstallForm = !showInstallForm">Install from Git</button>
      <button class="tk-button primary" :disabled="!plugins.dir" @click="askClaudeToCreate()">New plugin with Claude</button>
    </header>
    <div class="scroll">
      <div v-if="showInstallForm" class="install-section">
        <PluginInstall />
      </div>
      <p v-if="hasThemePlugins" class="elsewhere">Themes are in <button type="button" class="link" data-action="show-appearance" @click="showAppearance">Appearance</button>.</p>
      <div v-if="!onDisk.length" class="tk-empty">
        <strong>No plugins yet</strong>
        <span>Ask Claude to write one, or install from git above.</span>
      </div>
      <ul v-else class="list">
        <li v-for="p in filtered" :key="p.name" :class="p.state" :data-plugin="p.name">
          <div class="row">
            <div class="main">
              <strong>{{ p.manifest.displayName ?? p.name }}</strong>
              <span v-if="p.manifest.version" class="version">{{ p.manifest.version }}</span>
              <span class="state">{{ STATE[p.state] }}</span>
            </div>
            <!-- `.prevent`: the switch shows the plugin's state, which only changes if it really turns on or off. -->
            <input
              type="checkbox"
              role="switch"
              class="tk-switch"
              data-action="toggle"
              :checked="!isOff(p.state)"
              :disabled="p.state === 'loading'"
              :title="isOff(p.state) ? 'Turn on' : 'Turn off'"
              :aria-label="`${p.manifest.displayName ?? p.name} on`"
              @click.prevent="flip(p.name, $event)"
            />
            <button type="button" class="tk-icon-button" data-action="menu" aria-haspopup="menu" :aria-expanded="menu?.name === p.name" :aria-label="`More for ${p.manifest.displayName ?? p.name}`" title="More" @click="toggleMenu(p.name, $event)">···</button>
          </div>
          <div v-if="p.manifest.description" class="desc">{{ p.manifest.description }}</div>
          <div v-if="p.manifest.permissions?.length" class="meta">Can use: {{ p.manifest.permissions.join(', ') }}</div>
          <div v-if="dependenciesOf(p, false)" class="meta">Needs: {{ dependenciesOf(p, false) }}</div>
          <div v-if="dependenciesOf(p, true)" class="meta">Works with: {{ dependenciesOf(p, true) }}</div>
          <div v-if="p.state === 'blocked'" class="blocked" role="status">Not running: it {{ p.error }}.</div>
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
          <PluginDelete v-if="asking === p.name" :name="p.name" @close="asking = null" />
          <PluginFromGit :name="p.name" />
        </li>
      </ul>
      <div v-if="filtered.length === 0 && onDisk.length > 0" class="tk-empty">
        <span>No results</span>
      </div>
      <div v-if="builtIn.length" class="builtin-section">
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
    </div>
    <ContextMenu v-if="menu && menuItems.length" :x="menu.x" :y="menu.y" :anchor="menu.anchor" :items="menuItems" @close="menu = null" />
  </section>
</template>

<style scoped>
.plugins { flex: 1; min-height: 0; display: flex; flex-direction: column; font-size: 13px; }
.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 10px; border-bottom: 1px solid var(--tk-border); }
.search { flex: 1 1 160px; min-width: 0; }
.spacer { flex: 1; }
.filters { display: flex; gap: 8px; }
.elsewhere { margin: 0 0 8px; color: var(--tk-text-muted); font-size: 12px; }
.link { padding: 0; border: 0; background: none; font: inherit; color: var(--tk-accent); cursor: pointer; }
.scroll { flex: 1; min-height: 0; overflow: auto; padding: 10px; }
.install-section { margin-bottom: 12px; padding: 10px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: var(--tk-surface); }
.list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.list li { border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); padding: 10px; }
.list li.error { border-color: var(--tk-danger); }
.row { display: flex; align-items: center; gap: 10px; justify-content: space-between; }
.main { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.main strong { color: var(--tk-text); }
.version, .state { color: var(--tk-text-muted); font-size: 12px; }
.list li.active .state { color: var(--tk-ok); }
.list li.error .state { color: var(--tk-danger); }
.desc { margin: 6px 0 0; color: var(--tk-text-muted); font-size: 12px; overflow-wrap: anywhere; }
.meta { margin: 2px 0 0; color: var(--tk-text-muted); font-size: 12px; }
.blocked { margin: 4px 0 0; overflow-wrap: anywhere; color: var(--tk-text-muted); font-size: 12px; }
.tasks { margin-top: 6px; list-style: none; padding: 0; gap: 4px; }
.tasks li { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; border: 0; padding: 0; margin: 2px 0; }
.tasks .label { flex: 1 1 160px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text-muted); font-size: 12px; }
.error { margin-top: 6px; display: flex; flex-direction: column; align-items: flex-start; gap: 6px; }
.error pre { margin: 0; max-width: 100%; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--tk-danger); font-size: 12px; }
.builtin-section { margin-top: 16px; }
.builtin-section h2 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--tk-text-muted); margin: 0 0 6px; }
.builtin { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.builtin li { border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); padding: 6px 10px; }
.head { display: flex; align-items: center; gap: 8px; }
.head > span { color: var(--tk-text-muted); font-size: 12px; }
.empty { color: var(--tk-text-muted); }
code { font-family: var(--tk-font-mono); font-size: 12px; }
</style>
