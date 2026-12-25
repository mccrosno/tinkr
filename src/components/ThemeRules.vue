<script setup lang="ts">
// Every folder, chat project and chat that has a theme of its own, so one can be removed
// without going there.
import { findLook, lookName } from '../theme/styles'
import { computed } from 'vue'
import { chatProjects } from '../app/chatProjects'
import { scopedThemes } from '../app/scopedThemes'
import { UI_ICONS } from '../builtins/icons'
import { useAppearance } from '../stores/appearance'
import { useChat } from '../stores/chat'
import { THEME_SCOPES, type ThemeScope } from '../theme/scoped'
import { baseName } from '../workspace/fs'
import AppIcon from './AppIcon.vue'

const appearance = useAppearance()
const chat = useChat()

function place(scope: ThemeScope, key: string) {
  if (scope === 'folder') return { name: baseName(key) || key, kind: 'Folder', full: key }
  if (scope === 'project') return { name: chatProjects.get(key)?.name ?? 'A deleted project', kind: 'Project', full: '' }
  const title = chat.chats.find((c) => c.sessionId === key)?.title || chat.liveChats.find((c) => c.sessionId === key)?.title
  return { name: title || 'A chat in another folder', kind: 'Chat', full: '' }
}

const nameOf = (id: string) => {
  const look = findLook(appearance.themes, id)
  return look ? lookName(look) : `${id} (not loaded)`
}

const rows = computed(() => {
  const rules = scopedThemes.rules()
  return [...THEME_SCOPES].reverse().flatMap((scope) =>
    Object.entries(rules[scope]).map(([key, id]) => ({
      scope,
      key,
      ...place(scope, key),
      theme: nameOf(id),
    })),
  )
})
</script>

<template>
  <template v-if="rows.length">
    <h2>Themes by place</h2>
    <ul class="rules" data-testid="theme-rules">
      <li v-for="r in rows" :key="`${r.scope}:${r.key}`">
        <span class="what" :title="r.full || r.name">{{ r.name }}<small>{{ r.kind }} · {{ r.theme }}</small></span>
        <button type="button" class="tk-icon-button" title="Remove" :aria-label="`Remove the theme for ${r.name}`" @click="scopedThemes.set(r.scope, r.key, undefined)">
          <AppIcon :icon="{ path: UI_ICONS.close }" :size="14" />
        </button>
      </li>
    </ul>
  </template>
</template>

<style scoped>
h2 { font-size: calc(12px * var(--tk-text-scale)); text-transform: uppercase; letter-spacing: 0.05em; color: var(--tk-text-muted); margin: 14px 0 8px; }
.rules { list-style: none; margin: 0; padding: 0; }
li { display: flex; align-items: center; gap: 6px; }
li + li { margin-top: 4px; }
.what { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
small { display: block; overflow: hidden; text-overflow: ellipsis; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
</style>
