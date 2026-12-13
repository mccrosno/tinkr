<script setup lang="ts">
// Appearance's "Skins" (docs/design/skins-3.1.0.md §7.1 step 6): for each thing a theme or
// plugin offers a skin for, which one draws it, with a preview on its example. The choice is
// the setting appearance.skins.<target>; "Follow the theme" clears it. Appearance itself is an
// escape hatch (data-tk-skins="off"), so this panel is always drawn in Tinkr's look.
import { computed, onBeforeUnmount, ref } from 'vue'
import { DEFAULT_SKIN, skinRegistry } from '../kit/skin/registry'
import { useAppearance } from '../stores/appearance'
import { usePlugins } from '../stores/plugins'
import SkinPreview from './SkinPreview'

const appearance = useAppearance()
const plugins = usePlugins()

/** What each target is, in words. */
const NAMES: Record<string, string> = {
  'tk-segmented': 'Segmented buttons',
  'tk-tabs': 'Tabs',
  'tk-switch': 'Switches',
  'tk-chip': 'Chips',
  'tk-section': 'Sections',
  'tk-icon-button': 'Icon buttons',
  'tk-dock-tab': 'Panel tabs',
  'tk-stop': 'Stop button',
  'view:titlebar': 'Title bar',
  'view:rail': 'Side bar',
  'view:composer': 'Message box',
  'view:chatlog': 'Chat',
  'view:message': 'Messages',
  'view:permission': 'Permission cards',
  'view:question': 'Question cards',
  'card:*': 'Reply cards',
}
const nameOf = (target: string) => NAMES[target] ?? (target.startsWith('card:') ? `${target.slice(5)} cards` : target)

// The registry isn't reactive: count its changes.
const revision = ref(0)
const stop = skinRegistry.onDidChange(() => void revision.value++)
onBeforeUnmount(stop)

interface Row {
  target: string
  name: string
  offered: { id: string; provider: string; label: string }[]
  chosen: string
  /** What the theme picks, in words. */
  theme: string
  /** What draws it now (for the preview). */
  now: string
  card: boolean
}

const rows = computed<Row[]>(() => {
  void revision.value
  const chosen = appearance.skinChoices
  const targets = [...new Set([...skinRegistry.allSkins().map((d) => d.target), ...Object.keys(chosen)])].sort((a, b) => nameOf(a).localeCompare(nameOf(b)))
  return targets.map((target) => {
    const card = target.startsWith('card:')
    const offered = skinRegistry.allSkins().filter((d) => d.target === target).map((d) => ({ id: d.id, provider: d.provider, label: d.label ?? d.id }))
    const picked = skinRegistry.choices(target).theme
    const now = card ? (skinRegistry.resolveOpen([target])?.id ?? DEFAULT_SKIN) : skinRegistry.target(target) ? skinRegistry.resolve(target).def.id : DEFAULT_SKIN
    return { target, name: nameOf(target), offered, chosen: chosen[target] ?? '', theme: picked && picked !== DEFAULT_SKIN ? (offered.find((o) => o.id === picked)?.label ?? picked) : "Tinkr's look", now, card }
  })
})

const problems = ref<Record<string, string | null>>({})
const choose = (target: string, value: string) => appearance.setSkin(target, value || undefined)
</script>

<template>
  <div class="skins" data-testid="skins">
    <p v-if="!rows.length" class="note">No theme or plugin offers a skin. A skin draws tabs, the title bar, reply cards and more another way; themes list them in "skins".</p>
    <p v-if="plugins.safeMode && rows.length" class="note">Safe mode is on: everything is drawn in Tinkr's look.</p>
    <div v-for="row in rows" :key="row.target" class="row" :data-tk-target="row.target">
      <label class="choice">
        <span class="name">{{ row.name }}</span>
        <select :value="row.chosen" :data-testid="`skin-choice-${row.target}`" @change="choose(row.target, ($event.target as HTMLSelectElement).value)">
          <option value="">Follow the theme ({{ row.theme }})</option>
          <option :value="DEFAULT_SKIN">Tinkr's look</option>
          <option v-for="s in row.offered" :key="s.id" :value="s.id" :title="`${s.id} (${s.provider})`">{{ s.label }}</option>
        </select>
      </label>
      <SkinPreview v-if="!row.card" :target="row.target" :skin="row.now" class="preview" @problem="(p: string | null) => (problems[row.target] = p)" />
      <p v-if="problems[row.target]" class="problem" role="status">Not used: {{ problems[row.target] }}. The Console says more.</p>
    </div>
    <div v-if="rows.length" class="actions">
      <button type="button" data-testid="skins-tinkr-look" @click="appearance.useTinkrLook()">Use Tinkr's look everywhere</button>
      <button type="button" data-testid="skins-follow-theme" :disabled="!Object.keys(appearance.skinChoices).length" @click="appearance.followThemeSkins()">Follow the theme</button>
    </div>
  </div>
</template>

<style scoped>
.skins { display: flex; flex-direction: column; gap: 10px; }
.row { display: flex; flex-direction: column; gap: 6px; padding: 8px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); }
.choice { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.name { font-weight: 600; }
select { min-width: 0; max-width: 60%; }
.preview { display: flex; justify-content: center; padding: 8px; overflow: hidden; border-radius: var(--tk-radius-sm); background: var(--tk-bg); pointer-events: none; }
.problem { margin: 0; color: var(--tk-warn); font-size: calc(12px * var(--tk-text-scale)); }
.note { margin: 0; color: var(--tk-text-muted); }
.actions { display: flex; gap: 8px; flex-wrap: wrap; }
</style>
