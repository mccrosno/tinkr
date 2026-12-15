<script setup lang="ts">
// A gallery holding both cards a tool made (a screenshot) and the reply cards written right
// after it. As in CardGallery, every card stays drawn in one cell and one is visible.
import { computed, ref, watch } from 'vue'
import { openGallery, type Shown } from '../app/galleryView'
import { UI_ICONS } from '../builtins/icons'
import type { BlockPart } from '../chat/blocks/split'
import AppIcon from './AppIcon.vue'
import ArtifactCard from './ArtifactCard.vue'
import ReplyBlock from './ReplyBlock.vue'

const props = defineProps<{ cards: Shown[]; replies: BlockPart[]; /** The chat is working: open on the newest. */ live: boolean }>()

const total = computed(() => props.cards.length + props.replies.length)
const index = ref(props.live ? total.value - 1 : 0)
/** The user paged back: new cards no longer move the view. */
let held = false
watch(total, (n) => (index.value = held || !props.live ? Math.min(index.value, n - 1) : n - 1))
function go(i: number) {
  index.value = Math.max(0, Math.min(total.value - 1, i))
  held = index.value < total.value - 1
}

function onKeydown(e: KeyboardEvent) {
  if (e.defaultPrevented || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
  // A slider, a list or a video inside a card uses the arrows itself.
  if ((e.target as Element).closest('input, textarea, select, video, audio, [contenteditable]')) return
  e.preventDefault()
  go(index.value + (e.key === 'ArrowLeft' ? -1 : 1))
}
const items = computed(() => [...props.cards.map((artifact) => ({ artifact, block: undefined })), ...props.replies.map((block) => ({ artifact: undefined, block }))])
</script>

<template>
  <div class="mixed-gallery" data-tk-part="chat.gallery" @keydown="onKeydown">
    <div v-for="(item, i) in items" :key="i" class="item" :class="{ away: i !== index }" :aria-hidden="i !== index || undefined">
      <component
        :is="item.artifact ? ArtifactCard : ReplyBlock"
        v-bind="item.artifact ? { artifact: item.artifact, stage: 16 / 9, open: () => openGallery(() => cards, i, go) } : { ...item.block, streaming: live }"
      >
        <template #nav>
          <button type="button" class="tk-icon-button nav" title="Previous (←)" aria-label="Previous" :aria-disabled="index === 0" @click="go(index - 1)">
            <AppIcon :icon="{ path: UI_ICONS.chevronLeft }" :size="14" />
          </button>
          <span class="count" aria-live="polite">{{ index + 1 }} / {{ total }}</span>
          <button type="button" class="tk-icon-button nav" title="Next (→)" aria-label="Next" :aria-disabled="index === total - 1" @click="go(index + 1)">
            <AppIcon :icon="{ path: UI_ICONS.chevronRight }" :size="14" />
          </button>
        </template>
      </component>
    </div>
  </div>
</template>

<style scoped>
.mixed-gallery { display: grid; grid-template-columns: minmax(0, 1fr); }
.item { grid-area: 1 / 1; min-width: 0; }
.item :deep(.reply-block) { margin: 0; height: 100%; }
/* Hidden cards stay drawn (charts measure their width) but add no height: the gallery is as tall as the card shown. */
.away { visibility: hidden; max-height: 0; overflow: hidden; }
.nav { min-width: 22px; height: 22px; }
.count { flex: none; min-width: 34px; margin-right: 4px; text-align: center; font-variant-numeric: tabular-nums; white-space: nowrap; }
</style>
