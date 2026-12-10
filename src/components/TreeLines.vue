<script setup lang="ts">
// The connector lines of a nested list (chats, tasks): from a row's dot down, curving into
// the dot of each row under it. The list sets --indent, --dot-y and --line, and may set
// --tree-x (where the first dot's middle is); each row is `position: relative`.
defineProps<{ depth: number; last: boolean; rails: boolean[]; nested: boolean; open: boolean }>()
</script>

<template>
  <template v-for="(carries, i) in rails" :key="i"><span v-if="carries" class="tree-rail" :style="{ '--at': i }" aria-hidden="true" /></template>
  <span v-if="depth" class="tree-elbow" :style="{ '--at': depth - 1 }" aria-hidden="true" />
  <span v-if="depth && !last" class="tree-rail" :style="{ '--at': depth - 1 }" aria-hidden="true" />
  <span v-if="nested && open" class="tree-stem" :style="{ '--at': depth }" aria-hidden="true" />
</template>

<style scoped>
/* Drawn over the row's highlight, so a line is never cut by it. */
.tree-rail, .tree-stem, .tree-elbow { position: absolute; z-index: 1; left: calc(var(--tree-x, 17px) + var(--at) * var(--indent) - var(--line) / 2); pointer-events: none; }
.tree-rail, .tree-stem { width: var(--line); bottom: 0; background: var(--tk-tree-line); }
.tree-rail { top: 0; }
.tree-stem { top: calc(var(--dot-y) + 5px); }
.tree-elbow { top: 0; width: calc(var(--indent) - 5px + var(--line) / 2); height: calc(var(--dot-y) + var(--line) / 2); border-left: var(--line) solid var(--tk-tree-line); border-bottom: var(--line) solid var(--tk-tree-line); border-bottom-left-radius: min(10px, var(--tk-radius)); box-sizing: border-box; }
</style>
