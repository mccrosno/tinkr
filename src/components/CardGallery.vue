<script setup lang="ts">
// Reply cards that stand together (see groupBlocks in chat/blocks/split.ts), paged one at a
// time. Every card stays drawn, stacked in one cell with only the current one visible: the
// gallery takes the shown card's height, charts measure
// their width properly, and ticks and sliders aren't redrawn.
import { ref, watch } from 'vue'
import { UI_ICONS } from '../builtins/icons'
import type { BlockPart } from '../chat/blocks/split'
import AppIcon from './AppIcon.vue'
import ReplyBlock from './ReplyBlock.vue'

const props = defineProps<{ cards: BlockPart[]; streaming?: boolean }>()

const index = ref(props.streaming ? props.cards.length - 1 : 0)
/** The user paged back: new cards no longer move the view. */
let held = false
watch(
  () => props.cards.length,
  (n) => (index.value = held || !props.streaming ? Math.min(index.value, n - 1) : n - 1),
)
function go(i: number) {
  index.value = Math.max(0, Math.min(props.cards.length - 1, i))
  held = index.value < props.cards.length - 1
}

function onKeydown(e: KeyboardEvent) {
  if (props.cards.length < 2 || e.defaultPrevented || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
  // A slider, a text field or a list inside a card uses the arrows itself.
  if ((e.target as Element).closest('input, textarea, select, [contenteditable]')) return
  e.preventDefault()
  go(index.value + (e.key === 'ArrowLeft' ? -1 : 1))
}
</script>

<template>
  <div class="card-gallery" data-tk-part="chat.gallery" @keydown="onKeydown">
    <ReplyBlock v-for="(card, i) in cards" :key="i" v-bind="card" :siblings="cards" :streaming="streaming" class="card" :class="{ away: i !== index }" :aria-hidden="i !== index || undefined">
      <template v-if="cards.length > 1" #nav>
        <button type="button" class="tk-icon-button nav" title="Previous card (←)" aria-label="Previous card" :aria-disabled="index === 0" @click="go(index - 1)">
          <AppIcon :icon="{ path: UI_ICONS.chevronLeft }" :size="14" />
        </button>
        <span class="count" aria-live="polite">{{ index + 1 }} / {{ cards.length }}</span>
        <button type="button" class="tk-icon-button nav" title="Next card (→)" aria-label="Next card" :aria-disabled="index === cards.length - 1" @click="go(index + 1)">
          <AppIcon :icon="{ path: UI_ICONS.chevronRight }" :size="14" />
        </button>
      </template>
    </ReplyBlock>
  </div>
</template>

<style scoped>
.card-gallery { display: grid; grid-template-columns: minmax(0, 1fr); margin: 0.8em 0; }
.card { grid-area: 1 / 1; margin: 0; }
/* Hidden cards stay drawn (charts measure their width) but add no height: the gallery is as tall as the card shown. */
.away { visibility: hidden; max-height: 0; overflow: hidden; }
.nav { min-width: 22px; height: 22px; }
.count { flex: none; min-width: 34px; margin-right: 4px; text-align: center; font-variant-numeric: tabular-nums; white-space: nowrap; }
</style>
