<script setup lang="ts">
// The Plugins panel: every plugin, built-in or on disk, with its state (themes are in the
// Appearance panel instead). A plugin on disk is one line, and its name opens the details;
// problems and questions show either way. Those on disk can be turned on or off, reloaded,
// deleted, opened in the file manager, and (if broken) handed to Claude to fix. New ones can
// be asked of Claude or installed from git; those can be updated.
import { chatProjects } from '../app/chatProjects'
import { pluginPlaces } from '../app/pluginPlaces'
import { useAppearance } from '../stores/appearance'
import type { ThemeScope } from '../theme/scoped'
import { baseName } from '../workspace/fs'
import { computed, reactive, ref, watch } from 'vue'
import { host } from '../host'
import { UI_ICONS } from '../builtins/icons'
import { answerTask, backgroundRuns, declaredTasks, taskStatus } from '../plugins/backgroundTasks'
import { pluginLoader } from '../plugins/boot'
import { askClaudeToCreate, askClaudeToFix } from '../plugins/chatRequests'
import { declaredDependencies } from '../plugins/dependencies'
import { pluginMenuItems } from '../plugins/menu'
import { isThemePlugin } from '../plugins/themePlugins'
import { usePlugins, type PluginRecord } from '../stores/plugins'
import { useSettingsView } from '../stores/settingsView'
import { PANEL_PAGES } from '../app/panelSettings'
import AppIcon from './AppIcon.vue'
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

/** States whose switch is off. */
const isOff = (state: PluginRecord['state']) => state === 'disabled' || state === 'awaiting-approval' || state === 'paused'

/** On and Off are what the switch shows; the other states are also said in words. */
const stateNote = (state: PluginRecord['state']) => (state === 'active' || state === 'disabled' ? '' : STATE[state])

const titleOf = (p: PluginRecord) => p.manifest.displayName ?? p.name

/** The plugins whose details are open. */
const opened = reactive(new Set<string>())
const toggleDetails = (name: string) => void (opened.delete(name) || opened.add(name))

const tasksOf = (p: PluginRecord) => declaredTasks(p.manifest).tasks
/** A task not answered yet is a question, so it shows with the details closed too. */
const shownTasksOf = (p: PluginRecord) => tasksOf(p).filter((t) => opened.has(p.name) || taskStatus(p.name, t) === 'ask')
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
const showBuiltIn = ref(false)

/** The built-ins with something to set, and the section of Settings it is in. */
const BUILT_IN_SECTIONS: Record<string, string> = Object.fromEntries(PANEL_PAGES.map((p) => [p.id, p.name]))

function showSettings(section: string) {
  useSettingsView().showSection(section)
  void plugins.executeCommand('view.settings').catch(() => {}) // logged to the Console
}

/**
 * Turn a plugin on or off from its switch. The click is cancelled so that the switch only
 * moves if the plugin really changes; but a cancelled click makes the browser put the box
 * back as it was once the click is over, which can undo what was just drawn from the plugin's
 * state. So the box is set from the state again after that, and when the change is done.
 */
const appearance = useAppearance()
/** Where the switches apply: "" is everywhere. */
const scope = ref<ThemeScope | ''>('')
const scopes = computed(() => {
  const at = appearance.place
  if (!at) return []
  const project = chatProjects.get(at.projectId)
  const folder = at.sourceFolder ?? at.folder
  return [
    { value: '' as const, label: 'Everywhere' },
    ...(folder ? [{ value: 'folder' as const, label: `Folder: ${baseName(folder)}` }] : []),
    ...(project ? [{ value: 'project' as const, label: `Project: ${project.name}` }] : []),
    { value: 'chat' as const, label: 'This chat' },
  ]
})
watch(() => [appearance.place?.folder, appearance.place?.projectId].join('\n'), () => (scope.value = ''))

const switchedOn = (p: PluginRecord) => !isOff(p.state) && pluginPlaces.shown(p.name, appearance.place, scope.value)
/** Running, but everywhere says off: it was turned on for some places only. */
const someOnly = (p: PluginRecord) => !scope.value && !isOff(p.state) && pluginPlaces.rules()[p.name]?.everywhere === 'off'

async function flip(name: string, event: MouseEvent) {
  const box = event.currentTarget as HTMLInputElement
  const find = () => plugins.plugins.find((p) => p.name === name)
  const show = () => {
    const now = find()
    if (now) box.checked = switchedOn(now)
  }
  const wanted = find()
  if (!wanted) return
  const on = !switchedOn(wanted)
  let done: Promise<unknown> | undefined
  if (scope.value) {
    // Turning on, for one place, a plugin that is off: it runs, and shows only where turned on.
    if (on && isOff(wanted.state)) {
      pluginPlaces.set(name, '', null, 'off')
      done = pluginLoader()?.setEnabled(name, true)
    }
    pluginPlaces.set(name, scope.value, appearance.place, on ? 'on' : 'off')
  } else {
    if (on) pluginPlaces.set(name, '', null, undefined)
    if (on === isOff(wanted.state)) done = pluginLoader()?.setEnabled(name, on)
  }
  setTimeout(show, 0)
  await done
  show()
}

/** The open menu: the header's, the filter's or one plugin's. */
const menu = ref<{ key: string; x: number; y: number; anchor: HTMLElement } | null>(null)

function toggleMenu(key: string, event: MouseEvent) {
  const anchor = event.currentTarget as HTMLElement
  const r = anchor.getBoundingClientRect()
  menu.value = menu.value?.key === key ? null : { key, x: r.left, y: r.bottom + 4, anchor }
}

const menuItems = computed<MenuItem[]>(() => {
  const key = menu.value?.key
  if (!key) return []
  if (key === 'header') {
    return [
      { label: 'Install from Git…', action: 'install-git', run: () => (showInstallForm.value = true) },
      { label: 'Open plugins folder', action: 'plugins-folder', title: `Plugins live in ${plugins.dir ?? '~/.config/tinkr/plugins'} and reload when their files change.`, run: openPluginsFolder },
    ]
  }
  if (key === 'filter') {
    return FILTERS.map((f) => ({
      label: f.label,
      action: `filter-${f.value}`,
      hint: `${filter.value === f.value ? '✓ ' : ''}${onDisk.value.filter(f.has).length}`,
      run: () => (filter.value = f.value),
    }))
  }
  const [kind, name] = key.split(':')
  if (kind === 'built-in') return [{ label: 'Settings', action: 'settings', run: () => showSettings(BUILT_IN_SECTIONS[name!]!) }]
  const p = onDisk.value.find((x) => x.name === name)
  return p ? pluginMenuItems(p, () => (asking.value = asking.value === p.name ? null : p.name)) : []
})

function openPluginsFolder() {
  const dir = plugins.dir
  if (dir) host.shell.reveal({ paths: [dir] }).catch((e) => plugins.addLog('tinkr', 'error', `couldn't open ${dir}: ${String(e)}`))
}
</script>

<template>
  <section class="plugins" data-tk-part="plugins" data-testid="plugins-panel">
    <header class="bar">
      <div class="search">
        <input v-model="search" type="search" placeholder="Search plugins" aria-label="Search plugins" />
        <button type="button" class="tk-chip filter" data-action="filter" aria-haspopup="menu" :aria-expanded="menu?.key === 'filter'" :aria-pressed="filter !== 'all'" title="Show all, on or off" @click="toggleMenu('filter', $event)">
          {{ FILTERS.find((f) => f.value === filter)!.label }}
          <AppIcon :icon="{ path: UI_ICONS.chevronDown }" :size="12" />
        </button>
      </div>
      <span class="buttons">
        <button type="button" class="tk-icon-button new" data-action="new-plugin" :disabled="!plugins.dir" title="New plugin with Claude" aria-label="New plugin with Claude" @click="askClaudeToCreate()">
          <AppIcon :icon="{ path: UI_ICONS.plus }" :size="16" />
        </button>
        <button type="button" class="tk-icon-button" data-action="plugins-more" aria-haspopup="menu" :aria-expanded="menu?.key === 'header'" title="More" aria-label="More" @click="toggleMenu('header', $event)">
          <AppIcon :icon="{ path: UI_ICONS.more }" />
        </button>
      </span>
    </header>
    <div class="scroll">
      <label v-if="onDisk.length && scopes.length" class="scope" data-tk-part="plugins.scope" title="Where the switches apply. A plugin turned off for a place keeps running, but shows nothing there.">
        <span>Use for</span>
        <select v-model="scope">
          <option v-for="o in scopes" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </label>
      <div v-if="showInstallForm" class="install-section">
        <PluginInstall @close="showInstallForm = false" />
      </div>
      <p v-if="hasThemePlugins" class="elsewhere">Themes are in <button type="button" class="link" data-action="show-appearance" @click="showAppearance">Appearance</button>.</p>
      <div v-if="!onDisk.length" class="tk-empty">
        <strong>No plugins yet</strong>
        <span>Ask Claude to write one, or install one from Git in the menu above.</span>
      </div>
      <ul v-else-if="filtered.length" class="list tk-group">
        <li v-for="p in filtered" :key="p.name" :class="{ bad: p.state === 'error', off: isOff(p.state) }" :data-plugin="p.name" data-tk-part="plugins.row" :data-tk-state="p.state === 'error' ? 'error' : isOff(p.state) ? 'off' : undefined">
          <div class="row">
            <!-- `.prevent`: the switch shows the plugin's state, which only changes if it really turns on or off. -->
            <input
              type="checkbox"
              role="switch"
              class="tk-switch"
              data-action="toggle"
              :checked="switchedOn(p)"
              :disabled="p.state === 'loading'"
              :title="switchedOn(p) ? 'Turn off' : 'Turn on'"
              :aria-label="`${titleOf(p)} on`"
              @click.prevent="flip(p.name, $event)"
            />
            <button type="button" class="name" data-action="details" :aria-expanded="opened.has(p.name)" :title="p.manifest.description ? `${titleOf(p)}\n${p.manifest.description}` : titleOf(p)" @click="toggleDetails(p.name)">{{ titleOf(p) }}</button>
            <span v-if="stateNote(p.state)" class="state">{{ stateNote(p.state) }}</span>
            <span v-else-if="someOnly(p)" class="state" title="On for some folders, projects or chats. Turn on to show it everywhere.">Some places</span>
            <button type="button" class="tk-icon-button more" data-action="menu" aria-haspopup="menu" :aria-expanded="menu?.key === `plugin:${p.name}`" :aria-label="`More for ${titleOf(p)}`" title="More" @click="toggleMenu(`plugin:${p.name}`, $event)">
              <AppIcon :icon="{ path: UI_ICONS.more }" :size="16" />
            </button>
          </div>
          <div v-show="opened.has(p.name)" class="details">
            <div v-if="p.manifest.description" class="meta">{{ p.manifest.description }}</div>
            <div v-if="p.manifest.version" class="meta">Version {{ p.manifest.version }}</div>
            <div v-if="p.manifest.permissions?.length" class="meta">Can use: {{ p.manifest.permissions.join(', ') }}</div>
            <div v-if="dependenciesOf(p, false)" class="meta">Needs: {{ dependenciesOf(p, false) }}</div>
            <div v-if="dependenciesOf(p, true)" class="meta">Works with: {{ dependenciesOf(p, true) }}</div>
            <PluginFromGit :name="p.name" />
          </div>
          <div v-if="p.state === 'blocked'" class="meta below" role="status">Not running: it {{ p.error }}.</div>
          <ul v-if="shownTasksOf(p).length || runsOf(p.name).length" class="tasks below">
            <li v-for="t in shownTasksOf(p)" :key="t.id">
              <span class="label" :title="`Background task: ${t.title}\n${t.description}`">Task: {{ t.title }}</span>
              <template v-if="taskStatus(p.name, t) === 'allowed'">
                <span class="allowed" title="Allowed" aria-label="Allowed" role="img"><AppIcon :icon="{ path: UI_ICONS.check }" :size="14" /></span>
                <button type="button" class="tk-icon-button" data-action="background-task" title="Don't allow" aria-label="Don't allow" @click="answerTask(p.name, t, false)">
                  <AppIcon :icon="{ path: UI_ICONS.close }" :size="14" />
                </button>
              </template>
              <span v-else class="tk-actions">
                <button type="button" class="tk-button primary" data-action="background-task" @click="answerTask(p.name, t, true)">Allow</button>
                <button v-if="taskStatus(p.name, t) === 'ask'" type="button" class="tk-icon-button" data-action="refuse-task" title="Don't allow" aria-label="Don't allow" @click="answerTask(p.name, t, false)">
                  <AppIcon :icon="{ path: UI_ICONS.close }" :size="14" />
                </button>
              </span>
            </li>
            <li v-for="r in runsOf(p.name)" :key="r.key">
              <span class="label" :title="`${r.title} (${r.about})`">{{ r.queued ? 'Waiting' : 'Running' }}: {{ r.title }} ({{ r.about }})</span>
              <button type="button" class="tk-icon-button" data-action="stop-run" title="Stop" aria-label="Stop" @click="r.stop()">
                <AppIcon :icon="{ path: UI_ICONS.stop }" :size="16" />
              </button>
            </li>
          </ul>
          <div v-if="p.state === 'error'" class="problem below">
            <pre>{{ p.error }}</pre>
            <span class="tk-actions"><button type="button" class="tk-button primary" data-action="fix" title="Ask Claude to fix" @click="askClaudeToFix(p.name, p.error ?? '')">Fix</button></span>
          </div>
          <div v-if="asking === p.name" class="below"><PluginDelete :name="p.name" @close="asking = null" /></div>
        </li>
      </ul>
      <div v-else class="tk-empty">
        <span>No results</span>
      </div>
      <div v-if="builtIn.length" class="builtin-section">
        <button type="button" class="fold" data-action="built-in" :aria-expanded="showBuiltIn" @click="showBuiltIn = !showBuiltIn">
          <AppIcon :icon="{ path: showBuiltIn ? UI_ICONS.chevronDown : UI_ICONS.chevronRight }" :size="14" />
          Built in ({{ builtIn.length }})
        </button>
        <ul v-if="showBuiltIn" class="builtin tk-group">
          <li v-for="p in builtIn" :key="p.name" :data-builtin="p.name" data-tk-part="plugins.row">
            <span class="label" :title="titleOf(p)">{{ titleOf(p) }}</span>
            <span v-if="p.state !== 'active'" class="state">{{ STATE[p.state] }}</span>
            <button v-if="BUILT_IN_SECTIONS[p.name]" type="button" class="tk-icon-button more" data-action="menu" aria-haspopup="menu" :aria-expanded="menu?.key === `built-in:${p.name}`" :aria-label="`More for ${titleOf(p)}`" title="More" @click="toggleMenu(`built-in:${p.name}`, $event)">
              <AppIcon :icon="{ path: UI_ICONS.more }" :size="16" />
            </button>
          </li>
        </ul>
      </div>
    </div>
    <ContextMenu v-if="menu && menuItems.length" :key="menu.key" :x="menu.x" :y="menu.y" :anchor="menu.anchor" :items="menuItems" @close="menu = null" />
  </section>
</template>

<style scoped>
.plugins { flex: 1; min-height: 0; display: flex; flex-direction: column; font-size: calc(13px * var(--tk-text-scale)); container-type: inline-size; }
.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 8px 10px; border-bottom: 1px solid var(--tk-border); }
.search { flex: 1 1 90px; min-width: 0; display: flex; align-items: center; min-height: var(--tk-control-height); padding: 0 4px 0 12px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-control); background: var(--tk-surface); }
.search:focus-within { border-color: var(--tk-accent); }
.search input { flex: 1; min-width: 0; padding: 0; border: 0; background: none; color: var(--tk-text); outline: none; }
.search input::placeholder { color: var(--tk-text-muted); }
.filter { cursor: pointer; }
.buttons { display: flex; gap: 2px; margin-left: auto; }
.new, .new:hover:not(:disabled) { background: var(--tk-accent); color: var(--tk-on-accent); }
.new:hover:not(:disabled) { background: var(--tk-accent-hover); }
.scroll { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: auto; padding: 8px 10px 10px; }
.scroll > * { flex: none; }
.scroll > .tk-empty { flex: 1 0 auto; }
.scope { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.scope span { flex: none; }
.scope select { min-width: 0; max-width: 100%; }
.elsewhere { margin: 0 0 8px; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.link { padding: 0; border: 0; background: none; font: inherit; color: var(--tk-accent); cursor: pointer; }
.install-section { margin-bottom: 8px; padding: 10px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: var(--tk-surface); }
ul { list-style: none; margin: 0; padding: 0; }
.list > li { padding: 5px 6px 5px 10px; }
.list > li.bad { box-shadow: inset 2px 0 0 var(--tk-danger); }
.row { display: flex; align-items: center; gap: 8px; min-height: 28px; }
.name { flex: 1; min-width: 0; overflow: hidden; padding: 3px 0; border: 0; background: none; color: var(--tk-text); text-align: left; text-overflow: ellipsis; white-space: nowrap; }
.off .name { color: var(--tk-text-muted); }
.state { min-width: 0; overflow: hidden; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); text-overflow: ellipsis; white-space: nowrap; }
.bad .state { color: var(--tk-danger); }
.details { display: flex; flex-direction: column; gap: 3px; padding: 2px 4px 4px 42px; }
.below { margin-top: 4px; padding: 0 4px 2px 42px; }
.meta { color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); overflow-wrap: anywhere; }
.tasks li { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.tasks .label { flex: 1 1 90px; min-width: 0; overflow: hidden; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); text-overflow: ellipsis; white-space: nowrap; }
.allowed { display: inline-flex; color: var(--tk-ok); }
.problem { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
.problem pre { margin: 0; max-width: 100%; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--tk-danger); font-size: calc(12px * var(--tk-text-scale)); }
.builtin-section { margin-top: 12px; }
.fold { display: flex; align-items: center; gap: 4px; margin-bottom: 4px; padding: 2px 0; border: 0; background: none; color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); text-transform: uppercase; letter-spacing: 0.05em; }
.fold:hover { color: var(--tk-text); }
.builtin li { display: flex; align-items: center; gap: 8px; min-height: 34px; padding: 2px 6px 2px 10px; }
.builtin .label { flex: 1; min-width: 0; overflow: hidden; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); text-overflow: ellipsis; white-space: nowrap; }
/* Narrow: the details lose their indent, and a row's ⋯ waits for the pointer or the keyboard. */
@container (max-width: 220px) {
  .scroll { padding: 6px; }
  .details, .below { padding-left: 2px; }
  .row .more { display: none; }
  .row:hover .more, .row:focus-within .more, .row .more[aria-expanded='true'] { display: inline-flex; }
}
</style>
