<script setup lang="ts">
// In the message box's toolbar of a new chat in a git project: start it in a new worktree.
// Named only while on; where it goes and what it starts from are in the hover tip. The
// work is done when the message is sent (stores/worktrees.ts).
import { computed } from 'vue'
import { UI_ICONS } from '../builtins/icons'
import { useChat } from '../stores/chat'
import { useWorktrees } from '../stores/worktrees'
import AppIcon from './AppIcon.vue'

const chat = useChat()
const worktrees = useWorktrees()
const tip = computed(() => {
  const t = worktrees.wanted ? worktrees.preview(chat.draft) : null
  if (!t) return 'Work in a new worktree\nA new branch in a folder of its own, so this folder is left alone'
  return `${t.folder}\nBranch ${t.branch}, from ${t.base} as last committed. Uncommitted changes stay here.`
})
</script>

<template>
  <button v-if="worktrees.offered" type="button" class="toggle" :title="tip" aria-label="New worktree" :aria-pressed="worktrees.wanted" data-testid="worktree-toggle" @click="worktrees.choose(!worktrees.wanted)">
    <AppIcon :icon="{ path: UI_ICONS.fork }" :size="16" />
    <span v-if="worktrees.wanted">New worktree</span>
  </button>
</template>

<style scoped>
.toggle { display: inline-flex; flex: none; align-items: center; justify-content: center; gap: 6px; min-width: 28px; height: 28px; padding: 0 6px; border: 0; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); font-size: calc(12.5px * var(--tk-text-scale)); white-space: nowrap; }
.toggle:hover { background: var(--tk-surface-2); color: var(--tk-text); }
.toggle[aria-pressed='true'] { padding: 0 10px; background: var(--tk-surface-2); color: var(--tk-text); }
</style>
