<script setup lang="ts">
// Tinkr's mark (theme/mark.ts) in the theme's colors, or the theme's own icon.
import { computed } from 'vue'
import { MARK_INSET, MARK_LETTER, MARK_LETTER_COLOR, MARK_PANES, MARK_PANE_COLOR, MARK_RADIUS, MARK_SCALE, MARK_SIZE, MARK_TILE_COLOR } from '../theme/mark'
import { useAppearance } from '../stores/appearance'
import { fitIcon } from '../theme/icon'

const props = withDefaults(defineProps<{ size?: number }>(), { size: 18 })

const appearance = useAppearance()

/** The size of a pixel art icon: whole screen pixels per art pixel, in a `size` square. */
const sharp = computed(() => {
  const icon = appearance.icon
  if (!icon?.pixelated) return undefined
  const ratio = window.devicePixelRatio || 1
  const at = fitIcon(icon.width, icon.height, Math.round(props.size * ratio), true)
  const width = at.width / ratio
  const height = at.height / ratio
  return { width: `${width}px`, height: `${height}px`, margin: `${(props.size - height) / 2}px ${(props.size - width) / 2}px`, imageRendering: 'pixelated' as const }
})
</script>

<template>
  <img v-if="appearance.icon" class="logo" :src="appearance.icon.url" :width="size" :height="size" :style="sharp" alt="" draggable="false" />
  <svg v-else class="logo" :width="size" :height="size" :viewBox="`0 0 ${MARK_SIZE} ${MARK_SIZE}`" aria-hidden="true">
    <rect :width="MARK_SIZE" :height="MARK_SIZE" :rx="MARK_RADIUS" :style="{ fill: MARK_TILE_COLOR }" />
    <g :transform="`translate(${MARK_INSET} ${MARK_INSET}) scale(${MARK_SCALE})`">
      <path v-for="pane in MARK_PANES" :key="pane" :d="pane" :style="{ fill: MARK_PANE_COLOR }" />
      <path :d="MARK_LETTER" :style="{ fill: MARK_LETTER_COLOR }" />
    </g>
  </svg>
</template>

<style scoped>
.logo { flex: none; object-fit: contain; }
</style>
