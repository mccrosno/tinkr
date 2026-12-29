<script setup lang="ts">
// The plugin settings page, laid out like a game's mod menu: the plugins in a list, and
// the chosen one's settings on its own screen. In a wide panel they sit side by side; in
// a narrow one the list gives way to the screen, with a button back.
import { computed, nextTick, ref } from 'vue'
import { openPluginFolder } from '../../plugins/folder'
import { declaredSettings } from '../../plugins/settingsSchema'
import { isThemePlugin } from '../../plugins/themePlugins'
import { useLayout } from '../../stores/layout'
import { usePlugins, type PluginRecord } from '../../stores/plugins'
import { useSettings } from '../../stores/settings'
import { useSettingsView } from '../../stores/settingsView'
import { joinPath } from '../../workspace/fs'
import { UI_ICONS } from '../../builtins/icons'
import AppIcon from '../AppIcon.vue'
import PluginSettingsForm from './PluginSettingsForm.vue'

const registry = usePlugins()
const layout = useLayout()
const view = useSettingsView()
const settings = useSettings()
const back = ref<HTMLButtonElement>()

/** A plugin has a screen if there's something on it to change. */
const hasScreen = (e: { settings: unknown[]; tools: string[] }) => e.settings.length > 0 || e.tools.length > 0

/** Every plugin from disk, except themes (their settings are in Appearance): those with settings first. */
const entries = computed(() =>
  registry.plugins
    .filter((p) => !p.builtIn && !isThemePlugin(p, registry.themes, registry.panels.values()))
    .map((record) => ({
      name: record.name,
      title: record.manifest.displayName ?? record.name,
      record,
      settings: declaredSettings(record.manifest).settings,
      tools: Object.keys(settings.allowedTools(record.name)).sort(),
    }))
    .sort((a, b) => Number(!hasScreen(a)) - Number(!hasScreen(b)) || a.title.localeCompare(b.title)),
)
const configurable = computed(() => entries.value.filter(hasScreen))
/** The plugin that was picked, if it still has a screen. */
const picked = computed(() => configurable.value.find((e) => e.name === view.plugin))
/** What the screen shows (a wide panel always shows one). */
const current = computed(() => picked.value ?? configurable.value[0])

const OFF: Partial<Record<PluginRecord['state'], string>> = { disabled: 'Off', error: 'Error', 'awaiting-approval': 'Waiting for your OK', paused: 'Off', blocked: 'Needs another plugin' }

function note(e: (typeof entries.value)[number]) {
  const count = e.settings.length
  const tools = e.tools.length
  const allowed = tools ? `${tools} tool${tools === 1 ? '' : 's'} always allowed` : ''
  return [count ? `${count} setting${count === 1 ? '' : 's'}` : allowed ? '' : 'No settings', allowed, OFF[e.record.state]].filter(Boolean).join(' · ')
}

async function open(name: string) {
  view.plugin = name
  await nextTick()
  back.value?.focus() // only takes it in a narrow panel, where the list is now hidden
}
</script>

<template>
  <div class="plugin-settings" data-testid="plugin-settings">
    <div v-if="!configurable.length" class="empty">
      <p>{{ entries.length ? 'None of your plugins have settings.' : 'You have no plugins yet.' }}</p>
      <p>A plugin lists its settings in its <code>plugin.json</code>, and they appear here. You can ask Claude to add some.</p>
      <button type="button" class="quiet" @click="layout.show('plugins')">Manage plugins</button>
    </div>
    <div v-else class="columns" :class="{ picked: !!picked }">
      <div class="list">
        <ul aria-label="Plugins">
          <li v-for="e in entries" :key="e.name">
            <button type="button" :data-plugin="e.name" :disabled="!hasScreen(e)" :aria-current="current?.name === e.name || undefined" @click="open(e.name)">
              <span class="title">{{ e.title }}</span>
              <small>{{ note(e) }}</small>
            </button>
          </li>
        </ul>
        <button type="button" class="quiet" @click="layout.show('plugins')">Manage plugins</button>
      </div>
      <div v-if="current" class="screen">
        <header>
          <button ref="back" type="button" class="tk-icon-button back" title="All plugins" aria-label="All plugins" data-testid="all-plugins" @click="view.plugin = null"><AppIcon :icon="{ path: UI_ICONS.back }" :size="16" /></button>
          <h2>{{ current.title }}</h2>
          <small v-if="current.record.manifest.version">{{ current.record.manifest.version }}</small>
          <span class="spacer" />
          <button
            type="button"
            class="tk-icon-button"
            data-testid="open-plugin-folder"
            :title="registry.dir ? `Open folder\n${joinPath(registry.dir, current.name)}` : 'Open folder'"
            aria-label="Open folder"
            @click="openPluginFolder(current.name)"
          >
            <AppIcon :icon="{ path: UI_ICONS.folder }" :size="16" />
          </button>
        </header>
        <p v-if="current.record.manifest.description" class="description">{{ current.record.manifest.description }}</p>
        <p v-if="OFF[current.record.state]" class="off" role="status">This plugin isn’t running. Changes are saved, and used once it is.</p>
        <PluginSettingsForm v-if="current.settings.length" :key="current.name" :plugin="current.name" :settings="current.settings" />
        <section v-if="current.tools.length" class="allowed" data-testid="allowed-tools">
          <h3>Tools Claude may always use</h3>
          <ul>
            <li v-for="tool in current.tools" :key="tool">
              <code>{{ tool }}</code>
              <button type="button" class="tk-icon-button" :title="`Ask before running ${tool}`" :aria-label="`Ask before running ${tool}`" @click="settings.setAllowedTool(current.name, tool, undefined)">
                <AppIcon :icon="{ path: UI_ICONS.close }" :size="14" />
              </button>
            </li>
          </ul>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.plugin-settings { flex: 1; min-height: 0; display: flex; flex-direction: column; container-type: inline-size; }
.empty { padding: 16px 14px; color: var(--tk-text-muted); }
.empty p { max-width: 520px; margin: 0 0 10px; }
code { font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); }
.columns { flex: 1; min-height: 0; display: grid; grid-template-columns: 210px minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); }
.list { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; padding: 8px; overflow: auto; border-right: 1px solid var(--tk-border); }
ul { align-self: stretch; list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.list li button { display: flex; flex-direction: column; width: 100%; padding: 7px 10px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: var(--tk-surface); color: var(--tk-text); text-align: left; overflow-wrap: anywhere; }
.list li button:hover:enabled { background: var(--tk-surface-2); }
.list li button[aria-current] { border-color: var(--tk-accent); background: var(--tk-surface-2); }
.list li button:disabled { background: none; color: var(--tk-text-muted); cursor: default; }
.title { font-weight: 600; }
small { color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.screen { min-width: 0; padding: 12px 14px 24px; overflow: auto; }
.back { display: none; }
header { display: flex; align-items: center; gap: 6px; margin-bottom: 8px; padding-bottom: 8px; border-bottom: 1px solid var(--tk-border); }
.spacer { flex: 1; }
h2 { min-width: 0; margin: 0; overflow: hidden; font-size: calc(14px * var(--tk-text-scale)); text-overflow: ellipsis; white-space: nowrap; }
.quiet { padding: 0; border: 0; background: none; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.quiet:hover { color: var(--tk-text); }
.description { margin: 0 0 12px; color: var(--tk-text-muted); }
.allowed { margin-top: 16px; }
h3 { margin: 0 0 6px; font-size: calc(13px * var(--tk-text-scale)); }
.allowed li { display: flex; align-items: center; justify-content: space-between; gap: 8px; max-width: 420px; }
.allowed code { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.off { margin: 0 0 12px; padding: 6px 10px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); }

@container (max-width: 519px) {
  .columns { grid-template-columns: minmax(0, 1fr); }
  .list { border-right: 0; }
  .back { display: inline-flex; }
  .columns.picked .list, .columns:not(.picked) .screen { display: none; }
  /* The list is the whole page here, so nothing is "the one showing". */
  .list li button[aria-current] { border-color: var(--tk-border); background: var(--tk-surface); }
}
</style>
