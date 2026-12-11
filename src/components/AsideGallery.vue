<script setup lang="ts">
// Several cards placed on the same side (`chart@right` … `stats@right`, nothing between
// them): one slot beside the text with a pager, like a card gallery, instead of a column.
// As in CardGallery, every card stays drawn in one cell and one is visible, so the slot
// is as tall as its tallest card and the text beside it does not move as you page.
import { computed, ref, watch } from 'vue'
import { UI_ICONS } from '../builtins/icons'
import { asideWidthOf, type BlockPart } from '../chat/blocks/split'
import { blockFor } from '../chat/blocks/registry'
import AppIcon from './AppIcon.vue'
import ReplyBlock from './ReplyBlock.vue'

const props = defineProps<{ blocks: BlockPart[]; streaming?: boolean }>()
const total = computed(() => props.blocks.length)
const index = ref(0)
watch(total, (n) => (index.value = Math.min(index.value, n - 1)))
const go = (i: number) => (index.value = Math.max(0, Math.min(total.value - 1, i)))
/** As wide as the widest card asks. */
const width = computed(() =>
  Math.max(
    ...props.blocks.map((b) => {
      const aside = blockFor(b.name)?.def.aside
      return asideWidthOf(aside ? aside.width : undefined)
    }),
  ),
)
const place = computed(() => props.blocks[0]?.place)

function onKeydown(e: KeyboardEvent) {
  if (e.defaultPrevented || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
  if ((e.target as Element).closest('input, textarea, select, video, audio, [contenteditable]')) return
  e.preventDefault()
  go(index.value + (e.key === 'ArrowLeft' ? -1 : 1))
}
</script>

<template>
  <div class="aside-gallery" :class="place" data-tk-part="chat.aside-gallery" :style="{ '--tk-aside-width': `${width}px` }" @keydown="onKeydown">
    <div v-for="(b, i) in blocks" :key="i" class="item" :class="{ away: i !== index }" :aria-hidden="i !== index || undefined">
      <ReplyBlock v-bind="b" :streaming="streaming" stacked :siblings="blocks">
        <template #nav>
          <button type="button" class="tk-icon-button nav" title="Previous (←)" aria-label="Previous" :aria-disabled="index === 0" @click="go(index - 1)">
            <AppIcon :icon="{ path: UI_ICONS.chevronLeft }" :size="14" />
          </button>
          <span class="count" aria-live="polite">{{ index + 1 }} / {{ total }}</span>
          <button type="button" class="tk-icon-button nav" title="Next (→)" aria-label="Next" :aria-disabled="index === total - 1" @click="go(index + 1)">
            <AppIcon :icon="{ path: UI_ICONS.chevronRight }" :size="14" />
          </button>
        </template>
      </ReplyBlock>
    </div>
  </div>
</template>

<style scoped>
.aside-gallery { display: grid; grid-template-columns: minmax(0, 1fr); width: min(var(--tk-aside-width, 260px), 45%); margin-top: 0.3em; margin-bottom: 0.6em; }
.aside-gallery.right { float: right; margin-left: 1em; }
.aside-gallery.left { float: left; margin-right: 1em; }
@container md-reply (max-width: 560px) {
  .aside-gallery { float: none !important; width: auto; margin: 0.8em 0; }
}
.item { grid-area: 1 / 1; min-width: 0; }
.item :deep(.reply-block) { margin: 0; height: 100%; }
.away { visibility: hidden; }
.nav { min-width: 22px; height: 22px; }
.count { flex: none; min-width: 34px; margin-right: 4px; text-align: center; font-variant-numeric: tabular-nums; white-space: nowrap; }
</style>
