<script setup lang="ts">
// Several cards shown as one (which ones: chat/gallery.ts). Sounds alone are a playlist;
// anything else is paged through in one picture card.
import { computed, ref, watch } from 'vue'
import type { Artifact } from '../agent/types'
import { openGallery, type Shown } from '../app/galleryView'
import { UI_ICONS } from '../builtins/icons'
import AppIcon from './AppIcon.vue'
import ArtifactCard from './ArtifactCard.vue'
import SoundList from './SoundList.vue'

const props = defineProps<{ cards: Shown[]; /** The chat is working: open on the newest. */ live: boolean }>()

const sounds = computed(() => {
  const all = props.cards.filter((c): c is Extract<Artifact, { kind: 'audio' }> => c.kind === 'audio')
  return all.length === props.cards.length ? all : null
})

const index = ref(props.live ? props.cards.length - 1 : 0)
/** The user paged back: new cards no longer move the view. */
let held = false
watch(
  () => props.cards.length,
  (n) => (index.value = held ? Math.min(index.value, n - 1) : n - 1),
)
function go(i: number) {
  index.value = Math.max(0, Math.min(props.cards.length - 1, i))
  held = index.value < props.cards.length - 1
}
const current = computed(() => props.cards[Math.min(index.value, props.cards.length - 1)]!)

// The card keeps one shape, its first item's, so it doesn't jump while paging.
const measured = ref(0)
const first = computed(() => props.cards[0]!)
watch(
  () => (first.value.kind === 'image' && first.value.data ? `data:${first.value.mediaType};base64,${first.value.data}` : ''),
  (src) => {
    if (!src) return
    const img = new Image()
    img.onload = () => img.naturalHeight && (measured.value = img.naturalWidth / img.naturalHeight)
    img.src = src
  },
  { immediate: true },
)
const shape = computed(() => {
  const later = 'later' in first.value ? first.value.later : undefined
  return measured.value || (later?.width && later.height ? later.width / later.height : 16 / 9)
})

function onKeydown(e: KeyboardEvent) {
  // The seek bar and a video use the arrows themselves.
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLMediaElement) return
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
  e.preventDefault()
  go(index.value + (e.key === 'ArrowLeft' ? -1 : 1))
}
</script>

<template>
  <SoundList v-if="sounds" :sounds="sounds" />
  <ArtifactCard v-else :artifact="current" :stage="shape" :open="() => openGallery(() => cards, index, go)" @keydown="onKeydown">
    <template #nav>
      <button type="button" class="tk-icon-button nav" title="Previous (←)" aria-label="Previous" :aria-disabled="index === 0" data-testid="gallery-back" @click="go(index - 1)">
        <AppIcon :icon="{ path: UI_ICONS.chevronLeft }" :size="15" />
      </button>
      <span class="count" aria-live="polite">{{ index + 1 }} / {{ cards.length }}</span>
      <button type="button" class="tk-icon-button nav" title="Next (→)" aria-label="Next" :aria-disabled="index === cards.length - 1" data-testid="gallery-next" @click="go(index + 1)">
        <AppIcon :icon="{ path: UI_ICONS.chevronRight }" :size="15" />
      </button>
    </template>
  </ArtifactCard>
</template>

<style scoped>
.nav { min-width: 24px; height: 24px; }
.count { flex: none; min-width: 36px; text-align: center; font-variant-numeric: tabular-nums; white-space: nowrap; }
</style>
