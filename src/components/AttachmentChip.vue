<script setup lang="ts">
// A file attached to a message: a thumbnail for images, otherwise a chip with the name.
// A thumbnail opens large when clicked, where it can be marked up. In the composer it also
// has a remove button, and a marked-up copy can take the attachment's place.
import { computed } from 'vue'
import type { AttachmentPreview } from '../agent/types'
import { formatSize, imageUrl, isImage } from '../chat/attachments'
import { imageItem, useViewer } from '../stores/viewer'

const props = defineProps<{ file: AttachmentPreview & { id?: number; size?: number; note?: string }; removable?: boolean }>()
defineEmits<{ remove: [] }>()

const src = computed(() => (isImage(props.file.mediaType) ? imageUrl(props.file) : ''))
const kind = computed(() => (props.file.mediaType === 'application/pdf' ? 'PDF' : isImage(props.file.mediaType) ? 'Image' : props.file.mediaType === 'text/plain' ? 'Text' : 'File'))
const title = computed(() => [props.file.name, props.file.size !== undefined ? formatSize(props.file.size) : null, props.file.note].filter(Boolean).join(' · '))

/** Show the picture large, over the panels, as Claude's picture cards do (see ViewerOverlay.vue). */
function enlarge() {
  const replace = props.removable ? props.file.id : undefined
  useViewer().open(imageItem({ src: src.value, title: props.file.name }, 'tinkr', { replace }))
}
</script>

<template>
  <span class="attachment" :class="{ image: !!src }" :title="title" data-testid="attachment" data-tk-part="chat.attachment">
    <button v-if="src" type="button" class="picture" :aria-label="`View ${file.name} larger`" @click="enlarge">
      <img :src="src" :alt="file.name" />
    </button>
    <template v-else>
      <span class="kind">{{ kind }}</span>
      <span class="name">{{ file.name }}</span>
    </template>
    <button v-if="removable" type="button" class="remove" :aria-label="`Remove ${file.name}`" @click="$emit('remove')">×</button>
  </span>
</template>

<style scoped>
.attachment { position: relative; display: inline-flex; align-items: center; gap: 4px; max-width: 100%; padding: 1px 4px 1px 6px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: var(--tk-surface-2); font-size: calc(12px * var(--tk-text-scale)); }
.attachment.image { padding: 0; overflow: hidden; }
img { display: block; height: 56px; max-width: 140px; object-fit: cover; }
/* The ring is drawn inside the thumbnail: the chip clips anything outside it. */
.picture { display: block; padding: 0; border: 0; background: none; cursor: zoom-in; }
.picture:focus-visible { outline-offset: -2px; }
.kind { color: var(--tk-text-muted); }
.name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--tk-font-mono); font-size: calc(11.5px * var(--tk-text-scale)); }
.remove { border: 0; padding: 0 3px; background: none; color: var(--tk-text-muted); font-size: calc(14px * var(--tk-text-scale)); line-height: 1; }
.remove:hover { color: var(--tk-text); }
/* On a thumbnail, the button sits in the corner over the picture. */
.image .remove { position: absolute; top: 2px; right: 2px; background: var(--tk-surface); border-radius: var(--tk-radius-sm); padding: 0 4px; }
</style>
