<script setup lang="ts">
// Which theme the cards below pick: the one used everywhere, or this folder's, chat
// project's or chat's own. It starts on whichever is in effect, so picking a card changes
// what's on screen.
import { lookName } from '../theme/styles'
import { computed, watch } from 'vue'
import { chatProjects } from '../app/chatProjects'
import { UI_ICONS } from '../builtins/icons'
import { useAppearance } from '../stores/appearance'
import type { ThemeScope } from '../theme/scoped'
import { baseName } from '../workspace/fs'
import AppIcon from './AppIcon.vue'

/** "" is everywhere. */
const scope = defineModel<ThemeScope | ''>({ required: true })

const appearance = useAppearance()

// A customizable select can't end its own text with "…", so long names are cut here.
const short = (name: string) => (name.length > 14 ? `${name.slice(0, 13)}…` : name)

const options = computed(() => {
  const at = appearance.place
  const folder = at?.sourceFolder ?? at?.folder
  const project = chatProjects.get(at?.projectId)
  return [
    { value: '' as const, label: 'Everywhere', full: '' },
    ...(folder ? [{ value: 'folder' as const, label: `Folder: ${short(baseName(folder))}`, full: folder }] : []),
    ...(project ? [{ value: 'project' as const, label: `Project: ${short(project.name)}`, full: project.name }] : []),
    ...(at ? [{ value: 'chat' as const, label: 'This chat', full: '' }] : []),
  ]
})

// Back to what's in effect when the chat on screen moves somewhere else.
const where = computed(() => {
  const at = appearance.place
  return at ? JSON.stringify([at.chatKey, at.folder, at.projectId]) : ''
})
watch(where, () => (scope.value = appearance.scoped?.scope ?? ''), { immediate: true })

const own = computed(() => (scope.value ? appearance.ruleFor(scope.value) : null))
const NAMES: Record<ThemeScope, string> = { chat: 'this chat', project: 'its project', folder: 'its folder' }
/** Why picking here wouldn't change what's on screen. */
const hidden = computed(() => {
  const on = appearance.scoped
  if (!on || on.scope === scope.value) return ''
  const order: (ThemeScope | '')[] = ['chat', 'project', 'folder', '']
  return order.indexOf(on.scope) < order.indexOf(scope.value) ? `On screen: ${lookName(appearance.theme)}, set for ${NAMES[on.scope]}.` : ''
})
const title: Record<ThemeScope, string> = { chat: 'Remove this chat’s theme', project: 'Remove the project’s theme', folder: 'Remove the folder’s theme' }
</script>

<template>
  <div class="scope" data-testid="theme-scope">
    <label>
      <span>Use for</span>
      <select v-model="scope" :title="options.find((o) => o.value === scope)?.full || undefined">
        <option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>
    </label>
    <button v-if="scope && own" type="button" class="tk-icon-button" :title="title[scope]" :aria-label="title[scope]" @click="appearance.setFor(scope, undefined)">
      <AppIcon :icon="{ path: UI_ICONS.close }" :size="14" />
    </button>
  </div>
  <p v-if="hidden" class="hidden" role="status">{{ hidden }}</p>
</template>

<style scoped>
.scope { display: flex; align-items: center; gap: 4px; margin-bottom: 10px; }
label { display: flex; align-items: center; gap: 8px; min-width: 0; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
label span { flex: none; }
select { min-width: 0; max-width: 100%; white-space: nowrap; }
.hidden { margin: -4px 0 10px; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
</style>
