<script setup lang="ts">
// The Appearance panel: pick one theme (from Tinkr, from your files or from a plugin),
// and turn effects (blur) down. Each card previews the theme's colors and picture without
// applying it. Theme plugins are managed here too, from the ··· on their cards, as the
// Plugins panel leaves them out. Their settings, and those of Tinkr's own themes (also
// from the ···), open here in place of the cards.
import { computed, nextTick, ref, watch } from 'vue'
import { host } from '../host'
import tokensCss from '../styles/tokens.css?raw'
import { pluginLoader } from '../plugins/boot'
import { askClaudeToFix } from '../plugins/chatRequests'
import { pluginMenuItems } from '../plugins/menu'
import { declaredSettings } from '../plugins/settingsSchema'
import { openPluginFolder } from '../plugins/folder'
import { isThemePlugin } from '../plugins/themePlugins'
import type { GroupStyle } from '../layout/geometry'
import { useAppearance, type ControlLabels } from '../stores/appearance'
import { useEditor } from '../stores/editor'
import { useLayout } from '../stores/layout'
import { usePlugins, type PluginRecord } from '../stores/plugins'
import { useSettings } from '../stores/settings'
import { useSettingsView } from '../stores/settingsView'
import type { ResolvedTheme } from '../theme/apply'
import { allLooks, familyOf, findLook, lookName } from '../theme/styles'
import { USER_PREFIX, baseTokens, copyTheme } from '../theme/userThemes'
import { joinPath } from '../workspace/fs'
import { UI_ICONS } from '../builtins/icons'
import AppIcon from './AppIcon.vue'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'
import PluginDelete from './PluginDelete.vue'
import PluginFromGit from './PluginFromGit.vue'
import PluginSettingsForm from './settings/PluginSettingsForm.vue'
import ThemeRules from './ThemeRules.vue'
import ThemeScope from './ThemeScope.vue'
import Tk from './Tk'
import SkinsSection from './SkinsSection.vue'
import type { ThemeScope as Scope } from '../theme/scoped'
import TransparencySettings from './TransparencySettings.vue'

const appearance = useAppearance()
const CONTROL_CHOICES: { value: ControlLabels; label: string }[] = [
  { value: 'icons', label: 'Icons' },
  { value: 'both', label: 'Icons and names' },
  { value: 'text', label: 'Names' },
]
const GROUP_CHOICES: { value: GroupStyle; label: string }[] = [
  { value: 'frame', label: 'Frame with a name' },
  { value: 'compact', label: 'Compact border' },
]
const settings = useSettings()
const editor = useEditor()
const layout = useLayout()
const plugins = usePlugins()
const copying = ref(false)
/** What picking a card sets: the theme used everywhere (""), or one place's own. */
const scope = ref<Scope | ''>('')
/** The card marked: that scope's theme, or what's on screen if it has none of its own. */
const chosen = computed(() => (scope.value ? (appearance.ruleFor(scope.value)?.id ?? appearance.theme.id) : appearance.selectedId))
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
    // As registered: `appearance.theme` has the side that's on already mixed in.
    const t = allLooks(usePlugins().themes).find((p) => p.id === appearance.theme.id) ?? appearance.theme
    const kind = t.kind ?? systemKind()
    const file = await copyTheme(folder, { ...t, name: lookName(t) }, kind, baseTokens(tokensCss, kind), fetchPicture)
    await appearance.userThemes?.load()
    appearance.selectShown(USER_PREFIX + file.replace(/\.json$/, ''))
    if (await editor.open(joinPath(folder.dir, file))) layout.show('editor')
  } catch (e) {
    problem.value = `Couldn't copy the theme: ${String(e)}`
  } finally {
    copying.value = false
  }
}

function showFolder() {
  const dir = appearance.folder?.dir
  if (dir) host.shell.reveal({ paths: [dir] }).catch((e) => (problem.value = `Couldn't show ${dir}: ${String(e)}`))
}

const source = (t: ResolvedTheme) => {
  let where = t.plugin === 'themes' ? t.name : `${t.name} (from the ${t.plugin} plugin)`
  if (t.id.startsWith(USER_PREFIX)) where = `${t.name} (themes/${familyOf(t.id).slice(USER_PREFIX.length)}.json)`
  // The hosts it may load files from (its "remote" list), so the user can see them before picking it.
  return t.remote?.length ? `${where}. Loads files from ${t.remote.join(', ')}.` : where
}

// --- Theme plugins ---------------------------------------------------------------

const themePlugins = computed(() => plugins.plugins.filter((p) => isThemePlugin(p, plugins.themes, plugins.panels.values())))

/**
 * One card for each theme, and one for each theme plugin that has none to show because it
 * isn't loaded (off, waiting for an OK, or broken).
 */
const cards = computed(() => [
  ...appearance.themes.map((t) => {
    // A theme's card shows the look marked, or else the one it would pick.
    const theme = (familyOf(chosen.value) === t.id ? findLook(appearance.themes, chosen.value) : undefined) ?? appearance.lookOf(t)
    return { key: t.id, theme: theme as ResolvedTheme | null, styles: t.styles, plugin: themePlugins.value.find((p) => p.name === t.plugin) }
  }),
  ...themePlugins.value
    .filter((p) => !appearance.themes.some((t) => t.plugin === p.name))
    .map((p) => ({ key: `plugin:${p.name}`, theme: null as ResolvedTheme | null, styles: undefined as ResolvedTheme[] | undefined, plugin: p as PluginRecord | undefined })),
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

/** A style's dot: half its panel color, half its accent. */
function swatchOf(t: ResolvedTheme) {
  const p = preview(t)
  return { background: `linear-gradient(135deg, ${p.sidePanel.background} 50%, ${p.accent.background} 50%)` }
}

/** Picking a theme whose plugin isn't loaded loads it (asking first if need be), then picks it. */
async function pick(card: { theme: ResolvedTheme | null; plugin?: PluginRecord }) {
  const use = (id: string) => appearance.setFor(scope.value || null, id)
  if (card.theme) return use(card.theme.id)
  const name = card.plugin?.name
  if (!name) return
  await pluginLoader()?.turnOn(name)
  const added = appearance.themes.find((t) => t.plugin === name)
  if (added) use(added.id)
}

const broken = computed(() => themePlugins.value.filter((p) => p.state === 'error' || p.state === 'blocked'))
/** The plugin of the theme in use, if it's from one: where it can be updated from git. */
const current = computed(() => themePlugins.value.find((p) => p.name === appearance.theme.plugin))

// --- One theme's settings, in place of the cards --------------------------------

const view = useSettingsView()
const back = ref<HTMLButtonElement>()
/** Tinkr's own themes' settings are the "themes" plugin's, with keys "<theme id>.<name>". */
const BUILT_IN = 'themes:'
const builtInSettings = (id: string) => {
  const record = plugins.record('themes')
  return record ? declaredSettings(record.manifest).settings.filter((s) => s.key.startsWith(`${id}.`)) : []
}
/**
 * Whose settings are showing, if it's still there and has some: a theme plugin (by name),
 * or one of Tinkr's own themes ("themes:<id>").
 */
const editing = computed(() => {
  const shown = view.theme
  if (!shown) return null
  if (shown.startsWith(BUILT_IN)) {
    const theme = appearance.themes.find((t) => t.id === shown.slice(BUILT_IN.length))
    const list = theme ? builtInSettings(theme.id) : []
    return theme && list.length ? { key: shown, plugin: 'themes', title: theme.name, record: null, settings: list } : null
  }
  const record = themePlugins.value.find((p) => p.name === shown)
  const list = record ? declaredSettings(record.manifest).settings : []
  return record && list.length ? { key: shown, plugin: record.name, title: titleOf(record), record, settings: list } : null
})
watch(
  () => editing.value?.key,
  async (name) => {
    if (!name) return
    await nextTick()
    back.value?.focus()
  },
  { immediate: true },
)

/** The card whose ··· menu is open, and where. `name` is its plugin's, or "themes:<id>". */
const menu = ref<{ key: string; name: string; x: number; y: number; anchor: HTMLElement } | null>(null)
const menuName = (c: { theme: ResolvedTheme | null; plugin?: PluginRecord }) =>
  c.plugin ? c.plugin.name : c.theme && c.theme.plugin === 'themes' && builtInSettings(c.theme.id).length ? BUILT_IN + c.theme.id : null
const deletingName = ref<string | null>(null)

function toggleMenu(key: string, name: string, event: MouseEvent) {
  const anchor = event.currentTarget as HTMLElement
  const r = anchor.getBoundingClientRect()
  menu.value = menu.value?.key === key ? null : { key, name, x: r.left, y: r.bottom + 4, anchor }
}

const menuItems = computed<MenuItem[]>(() => {
  const name = menu.value?.name
  if (name?.startsWith(BUILT_IN)) return [{ label: 'Settings', action: 'settings', run: () => (view.theme = name) }]
  const p = themePlugins.value.find((x) => x.name === name)
  return p ? pluginMenuItems(p, () => (deletingName.value = p.name)) : []
})

const probe = computed(() => settings.appValue<{ p95: number } | null>('appearance.blurProbe', null))
const usesBlur = computed(() => appearance.theme.blur > 0 && !!appearance.theme.background && appearance.theme.translucency > 0)
</script>

<template>
  <section class="appearance" data-tk-part="appearance" data-testid="appearance" data-tk-skins="off">
    <div v-if="editing" class="scroll theme-settings" data-testid="theme-settings">
      <header>
        <button ref="back" type="button" class="tk-icon-button" title="Appearance" aria-label="Back to Appearance" data-action="back" @click="view.theme = null"><AppIcon :icon="{ path: UI_ICONS.back }" :size="16" /></button>
        <h3>{{ editing.title }}</h3>
        <small v-if="editing.record?.manifest.version">{{ editing.record.manifest.version }}</small>
        <span class="spacer" />
        <button v-if="editing.record" type="button" class="tk-icon-button" :title="`Open folder\n${editing.record.dir ?? ''}`" aria-label="Open folder" @click="openPluginFolder(editing.record.name)">
          <AppIcon :icon="{ path: UI_ICONS.folder }" :size="16" />
        </button>
      </header>
      <p v-if="editing.record?.manifest.description" class="note">{{ editing.record.manifest.description }}</p>
      <p v-if="editing.record && editing.record.state !== 'active'" class="note" role="status">This theme isn’t loaded. Changes are saved, and used once it is.</p>
      <PluginSettingsForm :key="editing.key" :plugin="editing.plugin" :settings="editing.settings" />
    </div>
    <!-- Hidden rather than removed, so the cards keep their place while settings show. -->
    <div v-show="!editing" class="scroll">
      <h2>Theme</h2>
      <ThemeScope v-model="scope" />
      <ul class="themes" role="radiogroup" aria-label="Theme">
        <li v-for="c in cards" :key="c.key" :data-plugin="c.plugin?.name">
          <button
            class="card"
            data-tk-part="appearance.theme"
            :data-tk-state="c.theme?.id === chosen ? 'active' : undefined"
            role="radio"
            :aria-checked="c.theme?.id === chosen"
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
            <span v-if="c.theme?.styleName" class="kind">{{ c.theme.styleName }}</span>
            <span v-if="c.theme" class="kind">{{ c.theme.kind ? (c.theme.kind === 'dark' ? 'Dark' : 'Light') : 'Follows your OS' }}{{ c.theme.background ? ' · picture' : '' }}{{ c.theme.backdrop ? ' · see-through' : '' }}{{ c.theme.id.startsWith(USER_PREFIX) ? ' · yours' : '' }}{{ c.theme.remote?.length ? ' · loads from the web' : '' }}</span>
            <span v-else class="kind">{{ UNLOADED[c.plugin!.state] }}</span>
          </button>
          <button
            v-if="menuName(c)"
            type="button"
            class="tk-icon-button more"
            data-action="menu"
            aria-haspopup="menu"
            :aria-expanded="menu?.key === c.key"
            :aria-label="`More for ${c.plugin ? titleOf(c.plugin) : c.theme!.name}`"
            title="More"
            @click="toggleMenu(c.key, menuName(c)!, $event)"
          >···</button>
          <!-- Beside the card's button, not in it: a button can't hold others. -->
          <div v-if="c.styles && c.styles.length > 1" class="styles" data-tk-part="appearance.styles" role="group" :aria-label="`Styles of ${c.theme!.name}`">
            <button
              v-for="s in c.styles"
              :key="s.id"
              type="button"
              class="style"
              :data-style="s.id"
              :style="swatchOf(s)"
              :title="s.styleName"
              :aria-label="s.styleName"
              :aria-pressed="s.id === c.theme!.id"
              @click="appearance.setFor(scope || null, s.id)"
            />
          </div>
        </li>
      </ul>

      <div v-for="p in broken" :key="p.name" class="broken" role="alert">
        <span>{{ titleOf(p) }}: {{ p.state === 'blocked' ? `not running, it ${p.error}.` : p.error }}</span>
        <button v-if="p.state === 'error'" type="button" class="tk-button" @click="askClaudeToFix(p.name, p.error ?? '')">Ask Claude to fix</button>
      </div>
      <PluginDelete v-if="deletingName" :key="deletingName" :name="deletingName" @close="deletingName = null" />
      <PluginFromGit v-if="current" :key="current.name" :name="current.name" />

      <ThemeRules />

      <h2>See-through</h2>
      <TransparencySettings />

      <h2>Your themes</h2>
      <div class="buttons">
        <button type="button" class="quiet" data-testid="copy-theme" :disabled="!appearance.folder || copying" @click="makeCopy">Copy this theme to a file</button>
        <button type="button" class="quiet" :title="appearance.folder?.dir" :disabled="!appearance.folder" @click="showFolder">Show themes folder</button>
      </div>
      <p class="note" title="Edit one and save it to see the change right away. A mistake in a file is reported in the Console. Plugins can add themes too (docs/plugins.md).">
        Each <code>.json</code> file in the themes folder is a theme.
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
        <span :title="`Blur can be slow where the system draws without a graphics card.${probe ? ` Measured here: ${probe.p95} ms a frame (over 25 ms turns it off by default).` : ''}`">
          Reduce effects
          <small>Turns off blur behind see-through panels.</small>
          <small v-if="!probe && usesBlur && appearance.probing">Measuring how fast blur draws here…</small>
        </span>
      </label>

      <h2>Controls</h2>
      <Tk
        name="segmented"
        label="Controls show"
        data-testid="control-labels"
        :options="CONTROL_CHOICES"
        :model-value="appearance.controlLabels"
        @update:model-value="(v: string) => appearance.setControlLabels(v as ControlLabels)"
      />
      <p class="note">What tabs, toggles and card buttons that have an icon show.</p>

      <h2>Groups</h2>
      <Tk
        name="segmented"
        label="Groups of panels look like"
        data-testid="group-style"
        :options="GROUP_CHOICES"
        :model-value="appearance.groupStyle"
        @update:model-value="(v: string) => appearance.setGroupStyle(v as GroupStyle)"
      />
      <p class="note">A frame has a title strip with the group's name. Compact is only a thin border around the panels, which leaves them the most room; drag the border to move the group, and right-click it for its menu.</p>

      <h2>Skins</h2>
      <SkinsSection />
    </div>
    <ContextMenu v-if="menu && menuItems.length" :x="menu.x" :y="menu.y" :anchor="menu.anchor" :items="menuItems" @close="menu = null" />
  </section>
</template>

<style scoped>
.appearance { flex: 1; min-height: 0; display: flex; flex-direction: column; font-size: calc(13px * var(--tk-text-scale)); }
.scroll { flex: 1; min-height: 0; overflow: auto; padding: 4px 12px 16px; }
h2 { font-size: calc(12px * var(--tk-text-scale)); text-transform: uppercase; letter-spacing: 0.05em; color: var(--tk-text-muted); margin: 14px 0 8px; }
.themes { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(150px, 100%), 1fr)); gap: 10px; }
.card { width: 100%; display: flex; flex-direction: column; align-items: stretch; gap: 4px; padding: 6px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); text-align: left; }
.card[aria-checked='true'] { border-color: var(--tk-accent); box-shadow: 0 0 0 1px var(--tk-accent); }
.swatch { display: flex; height: 70px; padding: 6px; border-radius: var(--tk-radius-sm); overflow: hidden; border: 1px solid var(--tk-border); }
.mini-panel { flex: none; }
.mini-panel.main { position: relative; flex: 1; }
.mini-accent { position: absolute; right: 8px; bottom: 8px; width: 28px; height: 8px; }
.themes li { position: relative; display: flex; flex-direction: column; gap: 6px; }
.themes li > .card { flex: 1; }
.styles { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 6px; }
.style { width: 22px; height: 22px; padding: 0; border: 2px solid var(--tk-border); border-radius: 50%; cursor: pointer; }
.style:hover { border-color: var(--tk-text-muted); }
.style[aria-pressed='true'] { border-color: var(--tk-text); }
.more { position: absolute; top: 10px; right: 10px; background: var(--tk-popup); }
.swatch.unloaded { align-items: center; justify-content: center; border-style: dashed; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.broken { margin-top: 8px; display: flex; flex-direction: column; align-items: flex-start; gap: 6px; color: var(--tk-danger); font-size: calc(12px * var(--tk-text-scale)); overflow-wrap: anywhere; }
.name { font-weight: 600; }
.theme-settings { padding-top: 10px; }
.theme-settings header { display: flex; align-items: center; gap: 6px; margin-bottom: 10px; padding-bottom: 8px; border-bottom: 1px solid var(--tk-border); }
.theme-settings header small { color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.theme-settings .spacer { flex: 1; }
.theme-settings h3 { min-width: 0; margin: 0; overflow: hidden; font-size: calc(14px * var(--tk-text-scale)); text-overflow: ellipsis; white-space: nowrap; }
.quiet { padding: 0; border: 0; background: none; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); text-align: left; }
.quiet:hover:enabled { color: var(--tk-text); }
.theme-settings .note { margin: 6px 0 12px; }
.kind { color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.option { display: flex; align-items: flex-start; gap: 8px; cursor: pointer; }
.option input { margin-top: 3px; accent-color: var(--tk-accent); }
.option small { display: block; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.buttons { display: flex; flex-wrap: wrap; gap: 14px; }
.note { margin: 8px 0 0; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); overflow-wrap: anywhere; }
.problem { color: var(--tk-danger); }
</style>
