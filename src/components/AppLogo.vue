<script setup lang="ts">
// Tinkr's mark (theme/mark.ts), in the theme's colors.
import { MARK_INSET, MARK_LETTER, MARK_LETTER_COLOR, MARK_PANES, MARK_PANE_COLOR, MARK_RADIUS, MARK_SCALE, MARK_SIZE, MARK_TILE_COLOR } from '../theme/mark'

withDefaults(defineProps<{ size?: number }>(), { size: 18 })
</script>

<template>
  <svg class="logo" :width="size" :height="size" :viewBox="`0 0 ${MARK_SIZE} ${MARK_SIZE}`" aria-hidden="true">
    <rect :width="MARK_SIZE" :height="MARK_SIZE" :rx="MARK_RADIUS" :style="{ fill: MARK_TILE_COLOR }" />
    <g :transform="`translate(${MARK_INSET} ${MARK_INSET}) scale(${MARK_SCALE})`">
      <path v-for="pane in MARK_PANES" :key="pane" :d="pane" :style="{ fill: MARK_PANE_COLOR }" />
      <path :d="MARK_LETTER" :style="{ fill: MARK_LETTER_COLOR }" />
    </g>
  </svg>
</template>

<style scoped>
.logo { flex: none; }
</style>
