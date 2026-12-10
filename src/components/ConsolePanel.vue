<script setup lang="ts">
// The Console panel: what plugins log, and their errors (failed loads, exceptions in
// commands or panels). An error from a plugin on disk can be handed to Claude.
import { prefs } from '../app/preferences'
import { computed, nextTick, ref, watch } from 'vue'
import { PANEL_ICONS, UI_ICONS } from '../builtins/icons'
import { askClaudeToFix } from '../plugins/chatRequests'
import { usePlugins, type LogEntry } from '../stores/plugins'
import AppIcon from './AppIcon.vue'
import PopupBox from './PopupBox.vue'

const plugins = usePlugins()
const textFilter = ref('')
const levelFilter = ref<'all' | 'errors'>(prefs.consoleErrorsOnly.get() ? 'errors' : 'all')
watch(() => prefs.consoleErrorsOnly.get(), (only) => (levelFilter.value = only ? 'errors' : 'all'))
const pluginFilter = ref('')
const list = ref<HTMLElement>()

const uniquePlugins = computed(() => [...new Set(plugins.log.map((l) => l.plugin))].sort())

const shown = computed(() => {
  let result = plugins.log

  if (levelFilter.value === 'errors') {
    result = result.filter((l) => l.level === 'error')
  }

  if (pluginFilter.value) {
    result = result.filter((l) => l.plugin === pluginFilter.value)
  }

  if (textFilter.value) {
    const q = textFilter.value.toLowerCase()
    result = result.filter((l) => l.text.toLowerCase().includes(q) || l.plugin.toLowerCase().includes(q))
  }

  return result
})

const errorCount = computed(() => plugins.log.filter((l) => l.level === 'error').length)

const menu = ref<{ x: number; y: number } | null>(null)
const moreButton = ref<HTMLElement>()
function toggleMenu() {
  const r = moreButton.value!.getBoundingClientRect()
  menu.value = menu.value ? null : { x: r.right - 200, y: r.bottom + 4 }
}
function showPlugin(name: string) {
  pluginFilter.value = name
  menu.value = null
}
function clear() {
  plugins.clearLog()
  pluginFilter.value = ''
  menu.value = null
}

const time = (ms: number) => new Date(ms).toLocaleTimeString()
/** Errors of plugins on disk (built-ins are Tinkr's own code). */
const fixable = (l: LogEntry) => l.level === 'error' && !!plugins.record(l.plugin)?.dir

// Keep the newest line in view, unless the user scrolled up to read.
watch(
  () => plugins.log.length,
  async () => {
    const el = list.value
    if (!el) return
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40
    await nextTick()
    if (atBottom) el.scrollTop = el.scrollHeight
  },
)
</script>

<template>
  <section class="console" data-tk-part="console" data-testid="console">
    <header class="bar">
      <input v-model="textFilter" class="tk-input search" type="search" placeholder="Filter messages" aria-label="Filter messages" />
      <button v-if="pluginFilter" type="button" class="tk-chip only" :title="`Showing only ${pluginFilter}. Click to show all`" @click="pluginFilter = ''">
        <span>{{ pluginFilter }}</span>
        <AppIcon :icon="{ path: UI_ICONS.close }" :size="10" />
      </button>
      <button
        type="button"
        class="tk-icon-button errors"
        :class="{ some: errorCount }"
        :aria-pressed="levelFilter === 'errors'"
        :title="levelFilter === 'errors' ? 'Show all messages' : 'Show only errors'"
        :aria-label="`Show only errors (${errorCount})`"
        @click="levelFilter = levelFilter === 'errors' ? 'all' : 'errors'"
      >
        <AppIcon :icon="{ path: PANEL_ICONS.console }" />
        <span v-if="errorCount">{{ errorCount }}</span>
      </button>
      <button ref="moreButton" type="button" class="tk-icon-button" title="More" aria-label="More" aria-haspopup="menu" @click="toggleMenu">
        <AppIcon :icon="{ path: UI_ICONS.more }" />
      </button>
    </header>
    <ol ref="list" class="lines">
      <li v-for="l in shown" :key="l.id" :class="l.level" :data-plugin="l.plugin" data-tk-part="console.row" :data-tk-state="l.level">
        <span v-if="prefs.consoleTimestamps.get()" class="time">{{ time(l.time) }}</span>
        <span class="plugin">{{ l.plugin }}</span>
        <pre class="text">{{ l.text }}</pre>
        <button v-if="fixable(l)" type="button" class="fix" title="Ask Claude to fix" @click="askClaudeToFix(l.plugin, l.text)">Fix</button>
      </li>
      <li v-if="!shown.length" class="empty">{{ !plugins.log.length ? 'Nothing logged yet. Plugins write here with api.log.' : 'No results.' }}</li>
    </ol>
    <PopupBox v-if="menu" :x="menu.x" :y="menu.y" :anchor="moreButton" label="Console" @close="menu = null">
      <template v-if="uniquePlugins.length">
        <div class="tk-menu-title">Show</div>
        <button v-for="p in ['', ...uniquePlugins]" :key="p" type="button" class="tk-menu-item" data-tk-part="menu.item" role="menuitemradio" :aria-checked="p === pluginFilter" @click="showPlugin(p)">
          {{ p || 'All plugins' }}
          <AppIcon v-if="p === pluginFilter" :icon="{ path: UI_ICONS.check }" :size="13" />
        </button>
        <div class="tk-menu-sep" role="separator" />
      </template>
      <button type="button" class="tk-menu-item" data-tk-part="menu.item" role="menuitem" :disabled="!plugins.log.length" @click="clear">Clear</button>
    </PopupBox>
  </section>
</template>

<style scoped>
.console { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; font-size: calc(12.5px * var(--tk-text-scale)); container-type: inline-size; }
.bar { display: flex; align-items: center; gap: 4px; min-width: 0; padding: 6px 6px 8px; border-bottom: 1px solid var(--tk-border); }
.search { flex: 1; width: 0; }
.only { flex: 0 1 auto; min-width: 0; max-width: 40%; }
.only span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.only svg { flex: none; }
.errors { gap: 3px; padding: 0 5px; }
.errors.some { color: var(--tk-danger); }
.errors.some:hover:not(:disabled), .errors.some[aria-pressed='true'] { color: var(--tk-danger); }
.lines { flex: 1; min-height: 0; overflow: auto; margin: 0; padding: 4px 0; list-style: none; font-family: var(--tk-font-mono); }
li { display: flex; align-items: baseline; gap: 10px; padding: 2px 10px; }
li.warn { background: color-mix(in srgb, var(--tk-warn) 10%, transparent); }
li.error { background: var(--tk-danger-bg); }
.time { flex: none; color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); }
.plugin { flex: none; color: var(--tk-accent); font-size: calc(12px * var(--tk-text-scale)); }
.text { flex: 1; min-width: 0; margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; }
li.error .text { color: var(--tk-danger); }
.fix { flex: none; padding: 0 4px; border: 0; background: none; color: var(--tk-text-muted); font: calc(12.5px * var(--tk-text-scale)) var(--tk-font); }
.fix:hover { color: var(--tk-text); }
.empty { color: var(--tk-text-muted); font-family: var(--tk-font); padding: 10px; }
/* Narrow: the message gets its own line under the time and plugin. */
@container (max-width: 340px) {
  li { flex-wrap: wrap; column-gap: 8px; }
  .text { order: 1; flex-basis: 100%; }
  .fix { margin-left: auto; }
}
</style>
