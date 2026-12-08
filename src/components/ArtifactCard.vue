<script setup lang="ts">
// Something Claude showed in the chat: a picture (a screenshot, or an image file from the
// project), a sound file (played right here, with the webview's own controls) or a small
// page. A page is drawn in an iframe that is sandboxed (its own origin, so it can't reach
// Tinkr or the user's files) and under a content policy that lets it run scripts and styles
// but load nothing from outside.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Artifact } from '../agent/types'
import { COPIED_MS } from '../chat/copy'
import { useNotifications } from '../stores/notifications'
import { imageItem, useViewer } from '../stores/viewer'
import { PAGE_HEIGHTS, mountPage, pageDocument, pageHeight, scrollColors } from '../app/pageView'
import AppIcon from './AppIcon.vue'
import { UI_ICONS } from '../builtins/icons'

const props = defineProps<{ artifact: Exclude<Artifact, { kind: 'memory' }> }>()

const tall = ref(false)
/** The picture's width over its height, known once it has loaded. The card is sized from it so it hugs the picture. */
const ratio = ref(0)
function loaded(e: Event) {
  const img = e.target as HTMLImageElement
  if (img.naturalHeight) ratio.value = img.naturalWidth / img.naturalHeight
}
/** As wide as the chat allows, but no wider than a picture of this shape can be at 70% of the window's height. */
const cardStyle = computed(() => (props.artifact.kind === 'image' && shape.value ? { width: `min(100%, calc(70vh * ${shape.value}))` } : {}))
/** A reopened chat's picture, sound or video that hasn't been fetched yet. */
const later = computed(() => ('later' in props.artifact ? props.artifact.later : undefined))
/** Until it has loaded, the shape its size says, so it takes the room it will need. */
const shape = computed(() => {
  const { width, height } = later.value ?? {}
  return ratio.value || (width && height ? width / height : 0)
})
const copied = ref(false)

const src = computed(() => (props.artifact.kind === 'image' ? `data:${props.artifact.mediaType};base64,${props.artifact.data}` : ''))
const srcdoc = computed(() => (props.artifact.kind === 'html' ? pageDocument(props.artifact.html, scrollColors()) : ''))

// The frame is as tall as the page says it is, within limits.
const frame = ref<HTMLIFrameElement>()
const wanted = ref(0)
function heard(e: MessageEvent) {
  if (e.source === frame.value?.contentWindow && e.data?.tkPage === 'height' && Number.isFinite(e.data.value)) wanted.value = e.data.value
}
onMounted(() => window.addEventListener('message', heard))
onBeforeUnmount(() => window.removeEventListener('message', heard))

/** Show the page over the panels, where it can be zoomed. */
function expand() {
  if (props.artifact.kind !== 'html') return
  const { html, title } = props.artifact
  useViewer().open({ title: title || 'Page', owner: 'tinkr', size: 'fill', mount: (el) => mountPage(el, html, title, () => useViewer().close('tinkr')) })
}

/**
 * A sound or video plays from a blob URL rather than a data URL: a long base64 string in `src` is
 * slow to seek in. Made when the data is there (a reopened chat's comes later) and released with the card.
 */
const mediaSrc = ref('')
const release = () => mediaSrc.value && URL.revokeObjectURL(mediaSrc.value)
watch(
  () => (props.artifact.kind === 'audio' || props.artifact.kind === 'video' ? props.artifact.data : ''),
  (data) => {
    release()
    mediaSrc.value = data && (props.artifact.kind === 'audio' || props.artifact.kind === 'video') ? blobUrl(data, props.artifact.mediaType) : ''
  },
  { immediate: true },
)
onBeforeUnmount(release)
function blobUrl(base64: string, type: string) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  return URL.createObjectURL(new Blob([bytes], { type }))
}

// The clipboard takes PNG pictures only.
const canCopy = computed(() => props.artifact.kind === 'image' && props.artifact.mediaType === 'image/png' && typeof ClipboardItem !== 'undefined')

/** Show the picture large, over the panels (see ViewerOverlay.vue). */
function enlarge() {
  if (props.artifact.kind !== 'image') return
  useViewer().open(imageItem({ src: src.value, title: props.artifact.title, ...(props.artifact.savedTo ? { note: props.artifact.savedTo } : {}) }, 'tinkr'))
}

async function copyImage() {
  try {
    const blob = await (await fetch(src.value)).blob()
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
    copied.value = true
    setTimeout(() => (copied.value = false), COPIED_MS)
  } catch {
    useNotifications().show({ level: 'warn', text: "The clipboard wouldn't take the picture." })
  }
}
</script>

<template>
  <figure class="artifact" :style="cardStyle" data-tk-part="chat.artifact" :data-tk-kind="artifact.kind" data-testid="artifact">
    <div v-if="later" class="later" :class="artifact.kind" :style="artifact.kind === 'audio' ? {} : { aspectRatio: shape || 16 / 9 }" role="status">
      {{ later.failed ? "Couldn't load this" : 'Loading…' }}
    </div>
    <button v-else-if="artifact.kind === 'image'" class="picture" title="View larger" aria-label="View the picture larger" @click="enlarge">
      <img :src="src" :alt="artifact.title" @load="loaded" />
    </button>
    <audio v-else-if="artifact.kind === 'audio'" class="sound" controls preload="metadata" :src="mediaSrc" :aria-label="artifact.title" />
    <video v-else-if="artifact.kind === 'video'" class="video" controls autoplay loop muted playsinline :src="mediaSrc" :aria-label="artifact.title" />
    <iframe
      v-else
      ref="frame"
      class="page"
      :style="{ height: `${pageHeight(wanted, tall)}px` }"
      sandbox="allow-scripts"
      referrerpolicy="no-referrer"
      :srcdoc="srcdoc"
      :title="artifact.title"
    />
    <figcaption>
      <span class="title">{{ artifact.title }}</span>
      <span v-if="(artifact.kind === 'image' || artifact.kind === 'video') && artifact.savedTo" class="saved" :title="artifact.savedTo">saved as {{ artifact.savedTo }}</span>
      <span v-if="artifact.kind === 'audio' && artifact.savedTo && artifact.savedTo !== artifact.title" class="saved" :title="artifact.savedTo">{{ artifact.savedTo }}</span>
      <span class="spacer" />
      <button v-if="artifact.kind === 'html' && wanted > PAGE_HEIGHTS.fit" class="tk-button small" @click="tall = !tall">{{ tall ? 'Shorter' : 'Taller' }}</button>
      <button v-if="artifact.kind === 'html'" class="tk-button small" data-testid="expand-page" @click="expand">Expand</button>
      <button v-if="canCopy" :disabled="!!later" class="tk-button small icon-only" :aria-label="copied ? 'Copied' : 'Copy the picture'" @click="copyImage">
        <AppIcon :icon="{ path: copied ? UI_ICONS.check : UI_ICONS.copy }" :size="14" />
      </button>
    </figcaption>
  </figure>
</template>

<style scoped>
.artifact { margin: 0 auto; min-width: 0; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); overflow: hidden; }
.picture { display: block; width: 100%; padding: 0; border: 0; background: var(--tk-code-bg); cursor: zoom-in; }
/* The card is already the picture's shape (see `cardStyle`), so the picture just fills it: no bands around it. */
.picture img { display: block; width: 100%; height: auto; }
.later { display: flex; align-items: center; justify-content: center; width: 100%; max-height: 70vh; background: var(--tk-code-bg); color: var(--tk-text-muted); font-size: 12px; }
.later.audio { height: 70px; }
.video { display: block; width: 100%; max-height: 70vh; background: var(--tk-code-bg); }
/* The player is the card: as wide as the chat, its height the webview's own. */
.sound { display: block; width: 100%; min-width: 0; padding: 8px; box-sizing: border-box; background: var(--tk-code-bg); }
.page { display: block; width: 100%; border: 0; background: var(--tk-surface); }
figcaption { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 4px 8px; font-size: 12px; color: var(--tk-text-muted); border-top: 1px solid var(--tk-border); }
.title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text); }
.saved { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--tk-font-mono); }
.spacer { flex: 1; }
.small { padding: 1px 6px; font-size: 12px; }
/* An icon alone would sit on the text baseline, above the middle. Square, so a fully rounded theme draws a circle. */
.icon-only { display: inline-flex; flex: none; align-items: center; justify-content: center; width: var(--tk-control-height); padding: 0; }
</style>
