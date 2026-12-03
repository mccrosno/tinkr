<script setup lang="ts">
// The Appearance panel: pick a theme (from Tinkr and from plugins), and turn effects
// (blur) down. Each card previews the theme's colors and picture without applying it.
import { computed, ref } from 'vue'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import tokensCss from '../styles/tokens.css?raw'
import { useAppearance } from '../stores/appearance'
import { useEditor } from '../stores/editor'
import { useLayout } from '../stores/layout'
import { useSettings } from '../stores/settings'
import type { ResolvedTheme } from '../theme/apply'
import { USER_PREFIX, baseTokens, copyTheme } from '../theme/userThemes'
import { joinPath } from '../workspace/fs'
import TransparencySettings from './TransparencySettings.vue'

const appearance = useAppearance()
const settings = useSettings()
const editor = useEditor()
const layout = useLayout()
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

const probe = computed(() => settings.appValue<{ p95: number } | null>('appearance.blurProbe', null))
const usesBlur = computed(() => appearance.theme.blur > 0 && !!appearance.theme.background && appearance.theme.translucency > 0)
</script>

<template>
  <section class="appearance" data-testid="appearance">
    <div class="scroll">
      <h2>Theme</h2>
      <ul class="themes" role="radiogroup" aria-label="Theme">
        <li v-for="t in appearance.themes" :key="t.id">
          <button
            class="card"
            role="radio"
            :aria-checked="t.id === appearance.theme.id"
            :data-theme="t.id"
            :title="source(t)"
            @click="appearance.select(t.id)"
          >
            <span class="swatch" :style="preview(t).card">
              <span class="mini-panel" :style="[preview(t).panel, preview(t).sidePanel, { width: preview(t).side }]" />
              <span class="mini-panel main" :style="preview(t).panel"><span class="mini-accent" :style="preview(t).accent" /></span>
            </span>
            <span class="name">{{ t.name }}</span>
            <span class="kind">{{ t.kind ? (t.kind === 'dark' ? 'Dark' : 'Light') : 'Follows your OS' }}{{ t.background ? ' · picture' : '' }}{{ t.backdrop ? ' · see-through' : '' }}{{ t.id.startsWith(USER_PREFIX) ? ' · yours' : '' }}</span>
          </button>
        </li>
      </ul>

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

      <p class="hint">Plugins can add themes too: a JSON file with colors and a picture is enough. See the README.</p>
    </div>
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
.name { font-weight: 600; }
.kind { color: var(--tk-text-muted); font-size: 12px; }
.option { display: flex; align-items: flex-start; gap: 8px; cursor: pointer; }
.option input { margin-top: 3px; accent-color: var(--tk-accent); }
.option small { display: block; color: var(--tk-text-muted); font-size: 12px; }
.hint { margin-top: 18px; color: var(--tk-text-muted); font-size: 12px; }
.buttons { display: flex; flex-wrap: wrap; gap: 8px; }
.note { margin: 8px 0 0; color: var(--tk-text-muted); font-size: 12px; overflow-wrap: anywhere; }
.problem { color: var(--tk-danger); }
</style>
