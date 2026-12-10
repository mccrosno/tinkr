<script setup lang="ts">
// Under the message box while a new chat's worktree is made, or if it couldn't be. The
// choice itself is the toolbar's toggle (WorktreeToggle.vue).
import { watch } from 'vue'
import { UI_ICONS } from '../builtins/icons'
import { useGit } from '../stores/git'
import { useWorktrees } from '../stores/worktrees'
import AppIcon from './AppIcon.vue'

const worktrees = useWorktrees()
// What a worktree starts from follows the branch checked out (the title bar's branch menu reads it).
const git = useGit()
watch(() => git.label, () => void worktrees.refreshOffer())
</script>

<template>
  <div v-if="worktrees.creating || worktrees.error" class="worktree" data-tk-part="chat.worktree">
    <template v-if="worktrees.creating">
      <AppIcon :icon="{ path: UI_ICONS.fork }" :size="13" />
      <span>Making a worktree…</span>
    </template>
    <span v-else class="error" role="alert">{{ worktrees.error }}</span>
  </div>
</template>

<style scoped>
.worktree { display: flex; align-items: center; gap: 6px; max-width: 720px; margin: 2px auto -6px; min-width: 0; font-size: calc(12px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.error { min-width: 0; color: var(--tk-danger); overflow-wrap: anywhere; }
</style>
