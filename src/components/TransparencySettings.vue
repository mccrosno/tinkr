<script setup lang="ts">
// The see-through settings, shown in the Appearance panel: the desktop
// behind the window, and how much of it (or of the theme's picture) shows through the
// panels, one by one if wanted, and through the window behind them.
import { computed } from 'vue'
import { useAppearance } from '../stores/appearance'
import { usePlugins } from '../stores/plugins'
import { MAX_TRANSLUCENCY, type Backdrop } from '../theme/transparency'
import SettingRow from './settings/SettingRow.vue'

const appearance = useAppearance()
const plugins = usePlugins()

const NAMES: Record<Backdrop, string> = { clear: 'Clear', blur: 'Blurred', acrylic: 'Frosted grey', mica: 'Mica' }
const ABOUT: Record<Backdrop, string> = {
  clear: 'The desktop shows through as it is.',
  blur: 'Windows 11’s frosted glass. Solid while Tinkr isn’t active, and on Windows 10.',
  acrylic: 'Windows’ frosted glass. It moves smoothly, but greys out theme colors, and is solid while Tinkr isn’t active.',
  mica: 'A soft tint of your wallpaper, not what’s behind the window. Solid while Tinkr isn’t active.',
}

const chosen = computed(() => appearance.choices.backdrop)
const inEffect = computed(() => appearance.transparency.backdrop)
/** A saved choice this system doesn't offer ("clear" on Windows) shows as what it gets. */
const selected = computed(() => (!chosen.value || chosen.value === 'off' || appearance.supported.includes(chosen.value) ? (chosen.value ?? '') : (inEffect.value ?? 'off')))
const themeSays = computed(() => (appearance.theme.backdrop ? NAMES[appearance.theme.backdrop] : 'off'))
const backdropTip = computed(() => (inEffect.value ? ABOUT[inEffect.value] : 'Show the desktop behind Tinkr.'))
/** Is there anything to see through to? */
const behind = computed(() => !!inEffect.value || !!appearance.theme.background)

const panels = computed(() => [...plugins.panels.values()].map((p) => ({ id: p.id, title: p.title })).sort((a, b) => a.title.localeCompare(b.title)))
const ownCount = computed(() => Object.keys(appearance.choices.panel).length)

const MAX = MAX_TRANSLUCENCY * 100
const percent = (n: number) => Math.round(n * 100)
const slid = (e: Event) => Number((e.target as HTMLInputElement).value) / 100
const of = (id: string) => appearance.transparency.panel[id] ?? appearance.transparency.panels
</script>

<template>
  <div class="transparency" data-testid="transparency">
    <SettingRow
      v-if="appearance.supported.length"
      v-slot="{ bind }"
      label="See through the window"
      :tip="backdropTip"
      :changed="chosen !== undefined"
      @reset="appearance.setBackdrop(undefined)"
    >
      <select v-bind="bind" data-testid="backdrop" :value="selected" @change="appearance.setBackdrop((($event.target as HTMLSelectElement).value || undefined) as Backdrop | 'off' | undefined)">
        <option value="">From the theme ({{ themeSays }})</option>
        <option value="off">Off</option>
        <option v-for="b in appearance.supported" :key="b" :value="b">{{ NAMES[b] }}</option>
      </select>
    </SettingRow>
    <SettingRow v-else label="See through the window" description="Not available on macOS yet." />

    <SettingRow
      v-slot="{ bind }"
      label="Panels see-through"
      :description="behind ? undefined : 'Needs see-through or a picture.'"
      tip="For every panel. Menus stay solid."
      :changed="appearance.choices.panels !== undefined"
      @reset="appearance.setPanels(undefined)"
    >
      <input v-bind="bind" type="range" data-testid="see-through-panels" min="0" :max="MAX" step="5" :disabled="!behind" :value="percent(appearance.transparency.panels)" @input="appearance.setPanels(slid($event))" />
      <output>{{ percent(appearance.transparency.panels) }}%</output>
    </SettingRow>

    <SettingRow
      v-if="inEffect"
      v-slot="{ bind }"
      label="Window see-through"
      tip="The theme’s color or picture behind the panels and bars. Lower it for more of the theme, raise it for more of the desktop."
      :changed="appearance.choices.frame !== undefined"
      @reset="appearance.setFrame(undefined)"
    >
      <input v-bind="bind" type="range" data-testid="see-through-frame" min="0" :max="MAX" step="5" :value="percent(appearance.transparency.frame)" @input="appearance.setFrame(slid($event))" />
      <output>{{ percent(appearance.transparency.frame) }}%</output>
    </SettingRow>

    <details v-if="behind" data-testid="per-panel">
      <summary>Individual panels{{ ownCount ? ` (${ownCount} set by you)` : '' }}</summary>
      <SettingRow
        v-for="p in panels"
        :key="p.id"
        v-slot="{ bind }"
        :label="p.title"
        :changed="p.id in appearance.choices.panel"
        @reset="appearance.setPanel(p.id, undefined)"
      >
        <input v-bind="bind" type="range" :data-panel-see-through="p.id" min="0" :max="MAX" step="5" :value="percent(of(p.id))" @input="appearance.setPanel(p.id, slid($event))" />
        <output>{{ percent(of(p.id)) }}%</output>
      </SettingRow>
    </details>
  </div>
</template>

<style scoped>
.transparency { max-width: 640px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); overflow: hidden; overflow-wrap: anywhere; }
details, .setting + .setting { border-top: 1px solid var(--tk-border); }
summary { padding: 9px 12px; cursor: pointer; }
details .setting { border-top: 1px solid var(--tk-border); padding-left: 24px; }
output { min-width: 36px; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); text-align: right; font-variant-numeric: tabular-nums; }
</style>
