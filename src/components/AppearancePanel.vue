<script setup lang="ts">
// The Appearance panel: pick one theme (from Tinkr, from your files or from a plugin),
// and turn effects (blur) down. Each card previews the theme's colors and picture without
// applying it. Theme plugins are managed here too, from the ··· on their cards, as the
// Plugins panel leaves them out; their settings open here, in place of the cards.
import { computed, nextTick, ref, watch } from 'vue'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import tokensCss from '../styles/tokens.css?raw'
import { pluginLoader } from '../plugins/boot'
import { askClaudeToFix } from '../plugins/chatRequests'
import { pluginMenuItems } from '../plugins/menu'
import { declaredSettings } from '../plugins/settingsSchema'
import { openPluginFolder } from '../plugins/folder'
import { isThemePlugin } from '../plugins/themePlugins'
import { useAppearance } from '../stores/appearance'
import { useEditor } from '../stores/editor'
import { useLayout } from '../stores/layout'
import { usePlugins, type PluginRecord } from '../stores/plugins'
import { useSettings } from '../stores/settings'
import { useSettingsView } from '../stores/settingsView'
import type { ResolvedTheme } from '../theme/apply'
import { USER_PREFIX, baseTokens, copyTheme } from '../theme/userThemes'
import { joinPath } from '../workspace/fs'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'
import PluginDelete from './PluginDelete.vue'
import PluginFromGit from './PluginFromGit.vue'
import PluginSettingsForm from './settings/PluginSettingsForm.vue'
import TransparencySettings from './TransparencySettings.vue'

const appearance = useAppearance()
const settings = useSettings()
const editor = useEditor()
const layout = useLayout()
const plugins = usePlugins()
const copying = ref(false)
const problem = ref('')

/** Preview colors when a theme doesn't set them: Tinkr's own (keep in step with tokens.css). */
const BASE = {
  dark: { bg: '#15161a', surface: '#1c1d22', text: '#e6e7eb', accent: '#d97757' },
  light: { bg: '#f6f5f2', surface: '#ffffff', text: '#1f1e1c', accent: '#c2613f' },
}
const systemKind = () => (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')

/** A small picture of a theme: its colors, and its shape (gaps, corners and side bar). */
function preview(t: ResolvedTheme) {
  const base = BASE[t.kind ?? systemKind()]
  const own = (name: string) => t.tokens[name] ?? t.tokens[`--tk-${name}`]
  const color = (name: keyof typeof base) => own(name) ?? base[name]
  const px = (name: string, usual: number) => {
    const set = parseFloat(own(name) ?? '')
    return Number.isNaN(set) ? usual : set
  }
  // A theme that follows the OS shows half of each: light on the left, dark on the right.
  const halves = !t.kind && !own('bg')
  const radius = Math.min(px('radius-card', 14) / 2, 8)
  return {
    card: {
      background: halves ? `linear-gradient(90deg, ${BASE.light.bg} 50%, ${BASE.dark.bg} 50%)` : color('bg'),
      gap: `${Math.max(1, px('gap', 8) / 2)}px`,
      ...(t.background ? { backgroundImage: `url(${JSON.stringify(t.background.url)})`, backgroundSize: t.background.size === 'tile' ? 'auto' : 'cover', backgroundPosition: t.background.position } : {}),
    },
    sidePanel: { background: halves ? BASE.light.surface : color('surface') },
    panel: { background: halves ? `linear-gradient(90deg, ${BASE.light.surface} 35%, ${BASE.dark.surface} 35%)` : color('surface'), borderRadius: `${radius}px`, opacity: t.background ? String(1 - t.translucency * 0.6) : '1' },
    side: own('nav')?.trim() === 'rail' ? '8%' : '22%',
    accent: { background: color('accent'), borderRadius: `${Math.min(px('radius-control', 999) / 3, 4)}px` },
  }
}

const fetchPicture = async (url: string) => {
  const blob = await (await fetch(url)).blob()
  return { type: blob.type, text: await blob.text() }
}

/** Copy the theme in use into the themes folder, switch to the copy and open it to edit. */
async function makeCopy() {
  const folder = appearance.folder
  if (!folder || copying.value) return
  copying.value = true
  problem.value = ''
  try {
    const t = appearance.theme
    const kind = t.kind ?? systemKind()
    const file = await copyTheme(folder, t, kind, baseTokens(tokensCss, kind), fetchPicture)
    await appearance.userThemes?.load()
    appearance.select(USER_PREFIX + file.replace(/\.json$/, ''))
    if (await editor.open(joinPath(folder.dir, file))) layout.show('editor')
  } catch (e) {
    problem.value = `Couldn't copy the theme: ${String(e)}`
  } finally {
    copying.value = false
  }
}

function showFolder() {
  const dir = appearance.folder?.dir
  if (dir) revealItemInDir(dir).catch((e) => (problem.value = `Couldn't show ${dir}: ${String(e)}`))
}

const source = (t: ResolvedTheme) => {
  if (t.id.startsWith(USER_PREFIX)) return `${t.name} (themes/${t.id.slice(USER_PREFIX.length)}.json)`
  return t.plugin === 'themes' ? t.name : `${t.name} (from the ${t.plugin} plugin)`
}

// --- Theme plugins ---------------------------------------------------------------

const themePlugins = computed(() => plugins.plugins.filter((p) => isThemePlugin(p, plugins.themes, plugins.panels.values())))

/**
 * One card for each theme, and one for each theme plugin that has none to show because it
 * isn't loaded (off, waiting for an OK, or broken).
 */
const cards = computed(() => [
  ...appearance.themes.map((t) => ({ key: t.id, theme: t as ResolvedTheme | null, plugin: themePlugins.value.find((p) => p.name === t.plugin) })),
  ...themePlugins.value
    .filter((p) => !appearance.themes.some((t) => t.plugin === p.name))
    .map((p) => ({ key: `plugin:${p.name}`, theme: null as ResolvedTheme | null, plugin: p as PluginRecord | undefined })),
])

const UNLOADED: Record<PluginRecord['state'], string> = {
  loading: 'Loading…',
  active: 'No theme to show',
  error: "Couldn't load",
  disabled: 'Pick to load it',
  'awaiting-approval': 'Waiting for your OK',
  paused: 'Off (safe mode)',
  blocked: 'Waiting for a plugin',
}

const titleOf = (p: PluginRecord) => p.manifest.displayName ?? p.name

/** Picking a theme whose plugin isn't loaded loads it (asking first if need be), then picks it. */
async function pick(card: { theme: ResolvedTheme | null; plugin?: PluginRecord }) {
  if (card.theme) return appearance.select(card.theme.id)
  const name = card.plugin?.name
  if (!name) return
  await pluginLoader()?.turnOn(name)
  const added = appearance.themes.find((t) => t.plugin === name)
  if (added) appearance.select(added.id)
}

const broken = computed(() => themePlugins.value.filter((p) => p.state === 'error' || p.state === 'blocked'))
/** The plugin of the theme in use, if it's from one: where it can be updated from git. */
const current = computed(() => themePlugins.value.find((p) => p.name === appearance.theme.plugin))

// --- One theme's settings, in place of the cards --------------------------------

const view = useSettingsView()
const back = ref<HTMLButtonElement>()
/** The theme plugin whose settings are showing, if it's still there and has some. */
const editing = computed(() => {
  const record = themePlugins.value.find((p) => p.name === view.theme)
  const list = record ? declaredSettings(record.manifest).settings : []
  return record && list.length ? { record, settings: list } : null
})
watch(
  () => editing.value?.record.name,
  async (name) => {
    if (!name) return
    await nextTick()
    back.value?.focus()
  },
  { immediate: true },
)

/** The theme plugin whose ··· menu is open, and where. */
const menu = ref<{ key: string; name: string; x: number; y: number; anchor: HTMLElement } | null>(null)
const deletingName = ref<string | null>(null)

function toggleMenu(key: string, name: string, event: MouseEvent) {
  const anchor = event.currentTarget as HTMLElement
  const r = anchor.getBoundingClientRect()
  menu.value = menu.value?.key === key ? null : { key, name, x: r.left, y: r.bottom + 4, anchor }
}

const menuItems = computed<MenuItem[]>(() => {
  const p = themePlugins.value.find((x) => x.name === menu.value?.name)
  return p ? pluginMenuItems(p, () => (deletingName.value = p.name)) : []
})

const probe = computed(() => settings.appValue<{ p95: number } | null>('appearance.blurProbe', null))
const usesBlur = computed(() => appearance.theme.blur > 0 && !!appearance.theme.background && appearance.theme.translucency > 0)
</script>

<template>
  <section class="appearance" data-testid="appearance">
    <div v-if="editing" class="scroll theme-settings" data-testid="theme-settings">
      <button ref="back" type="button" class="tk-button" data-action="back" @click="view.theme = null">← Appearance</button>
      <header>
        <h3>{{ titleOf(editing.record) }}</h3>
        <small v-if="editing.record.manifest.version">{{ editing.record.manifest.version }}</small>
        <span class="spacer" />
        <button type="button" class="tk-button" :title="editing.record.dir ?? undefined" @click="openPluginFolder(editing.record.name)">Open folder</button>
      </header>
      <p v-if="editing.record.manifest.description" class="note">{{ editing.record.manifest.description }}</p>
      <p v-if="editing.record.state !== 'active'" class="note" role="status">This theme isn’t loaded. Changes are saved, and used once it is.</p>
      <PluginSettingsForm :key="editing.record.name" :plugin="editing.record.name" :settings="editing.settings" />
    </div>
    <!-- Hidden rather than removed, so the cards keep their place while settings show. -->
    <div v-show="!editing" class="scroll">
      <h2>Theme</h2>
      <ul class="themes" role="radiogroup" aria-label="Theme">
        <li v-for="c in cards" :key="c.key" :data-plugin="c.plugin?.name">
          <button
            class="card"
            role="radio"
            :aria-checked="c.theme?.id === appearance.theme.id"
            :data-theme="c.theme?.id"
            :title="c.theme ? source(c.theme) : c.plugin?.manifest.description"
            :disabled="!c.theme && c.plugin?.state === 'loading'"
            @click="pick(c)"
          >
            <span v-if="c.theme" class="swatch" :style="preview(c.theme).card">
              <span class="mini-panel" :style="[preview(c.theme).panel, preview(c.theme).sidePanel, { width: preview(c.theme).side }]" />
              <span class="mini-panel main" :style="preview(c.theme).panel"><span class="mini-accent" :style="preview(c.theme).accent" /></span>
            </span>
            <span v-else class="swatch unloaded">No preview yet</span>
            <span class="name">{{ c.theme ? c.theme.name : titleOf(c.plugin!) }}</span>
            <span v-if="c.theme" class="kind">{{ c.theme.kind ? (c.theme.kind === 'dark' ? 'Dark' : 'Light') : 'Follows your OS' }}{{ c.theme.background ? ' · picture' : '' }}{{ c.theme.backdrop ? ' · see-through' : '' }}{{ c.theme.id.startsWith(USER_PREFIX) ? ' · yours' : '' }}</span>
            <span v-else class="kind">{{ UNLOADED[c.plugin!.state] }}</span>
          </button>
          <button
            v-if="c.plugin"
            type="button"
            class="tk-icon-button more"
            data-action="menu"
            aria-haspopup="menu"
            :aria-expanded="menu?.key === c.key"
            :aria-label="`More for ${titleOf(c.plugin)}`"
            title="More"
            @click="toggleMenu(c.key, c.plugin.name, $event)"
          >···</button>
        </li>
      </ul>

      <div v-for="p in broken" :key="p.name" class="broken" role="alert">
        <span>{{ titleOf(p) }}: {{ p.state === 'blocked' ? `not running, it ${p.error}.` : p.error }}</span>
        <button v-if="p.state === 'error'" type="button" class="tk-button" @click="askClaudeToFix(p.name, p.error ?? '')">Ask Claude to fix</button>
      </div>
      <PluginDelete v-if="deletingName" :key="deletingName" :name="deletingName" @close="deletingName = null" />
      <PluginFromGit v-if="current" :key="current.name" :name="current.name" />

      <h2>See-through</h2>
      <TransparencySettings />

      <h2>Your themes</h2>
      <div class="buttons">
        <button type="button" class="tk-button" data-testid="copy-theme" :disabled="!appearance.folder || copying" @click="makeCopy">Copy this theme to a file</button>
        <button type="button" class="tk-button" :disabled="!appearance.folder" @click="showFolder">Show themes folder</button>
      </div>
      <p class="note">
        Each <code>.json</code> file in <code>{{ appearance.folder?.dir ?? '~/.config/tinkr/themes' }}</code> is a theme. Edit
        one and save it to see the change right away. A mistake in a file is reported in the Console.
      </p>
      <p v-if="problem" class="problem" role="alert">{{ problem }}</p>

      <h2>Effects</h2>
      <label class="option">
        <input
          type="checkbox" class="tk-switch"
          data-testid="reduce-effects"
          :checked="appearance.reduceEffects === true"
          @change="appearance.setReduceEffects(($event.target as HTMLInputElement).checked)"
        />
        <span>
          Reduce effects
          <small>Turns off blur behind see-through panels. Blur can be slow where the system draws without a graphics card.</small>
          <small v-if="probe">Measured here: {{ probe.p95 }} ms a frame with blur (over 25 ms turns it off by default).</small>
          <small v-else-if="usesBlur && appearance.probing">Measuring how fast blur draws here…</small>
        </span>
      </label>

      <p class="hint">Plugins can add themes too: a JSON file with colors and a picture is enough. See docs/plugins.md in Tinkr's repository.</p>
    </div>
    <ContextMenu v-if="menu && menuItems.length" :x="menu.x" :y="menu.y" :anchor="menu.anchor" :items="menuItems" @close="menu = null" />
  </section>
</template>

<style scoped>
.appearance { flex: 1; min-height: 0; display: flex; flex-direction: column; font-size: 13px; }
.scroll { flex: 1; min-height: 0; overflow: auto; padding: 4px 12px 16px; }
h2 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--tk-text-muted); margin: 14px 0 8px; }
.themes { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(150px, 100%), 1fr)); gap: 10px; }
.card { width: 100%; display: flex; flex-direction: column; align-items: stretch; gap: 4px; padding: 6px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); text-align: left; }
.card[aria-checked='true'] { border-color: var(--tk-accent); box-shadow: 0 0 0 1px var(--tk-accent); }
.swatch { display: flex; height: 70px; padding: 6px; border-radius: var(--tk-radius-sm); overflow: hidden; border: 1px solid var(--tk-border); }
.mini-panel { flex: none; }
.mini-panel.main { position: relative; flex: 1; }
.mini-accent { position: absolute; right: 8px; bottom: 8px; width: 28px; height: 8px; }
.themes li { position: relative; }
.more { position: absolute; top: 10px; right: 10px; background: var(--tk-popup); }
.swatch.unloaded { align-items: center; justify-content: center; border-style: dashed; color: var(--tk-text-muted); font-size: 12px; }
.broken { margin-top: 8px; display: flex; flex-direction: column; align-items: flex-start; gap: 6px; color: var(--tk-danger); font-size: 12px; overflow-wrap: anywhere; }
.name { font-weight: 600; }
.theme-settings { padding-top: 10px; }
.theme-settings header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; margin-top: 12px; }
.theme-settings header small { color: var(--tk-text-muted); font-size: 12px; }
.theme-settings .spacer { flex: 1; }
.theme-settings h3 { margin: 0; font-size: 16px; overflow-wrap: anywhere; }
.theme-settings .note { margin: 6px 0 12px; }
.kind { color: var(--tk-text-muted); font-size: 12px; }
.option { display: flex; align-items: flex-start; gap: 8px; cursor: pointer; }
.option input { margin-top: 3px; accent-color: var(--tk-accent); }
.option small { display: block; color: var(--tk-text-muted); font-size: 12px; }
.hint { margin-top: 18px; color: var(--tk-text-muted); font-size: 12px; }
.buttons { display: flex; flex-wrap: wrap; gap: 8px; }
.note { margin: 8px 0 0; color: var(--tk-text-muted); font-size: 12px; overflow-wrap: anywhere; }
.problem { color: var(--tk-danger); }
</style>
