<script setup lang="ts">
// Something Claude showed in the chat: a picture (a screenshot, or an image file from the
// project), a sound file (played right here, with the webview's own controls) or a small
// page. A page is drawn in an iframe that is sandboxed (its own origin, so it can't reach
// Tinkr or the user's files) and under a content policy that lets it run scripts and styles
// but load nothing from outside. Scrolled far out of view, a page is taken away (a box of its
// height stays) and loaded afresh on the way back, and a video is paused.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Artifact } from '../agent/types'
import { COPIED_MS } from '../chat/copy'
import { useNearView } from '../chat/nearView'
import { useAppearance } from '../stores/appearance'
import { useNotifications } from '../stores/notifications'
import { imageItem, useViewer } from '../stores/viewer'
import { PAGE_HEIGHTS, mountPage, pageDocument, pageHeight, scrollColors } from '../app/pageView'
import AppIcon from './AppIcon.vue'
import KeepMenu from './KeepMenu.vue'
import SoundList from './SoundList.vue'
import SoundRow from './SoundRow.vue'
import SoundVolume from './SoundVolume.vue'
import { UI_ICONS } from '../builtins/icons'

const props = defineProps<{
  artifact: Exclude<Artifact, { kind: 'memory' }>
  /** In a gallery: the width over height the card keeps, whatever it shows. */
  stage?: number
  /** In a gallery: show it large. */
  open?: () => void
}>()

const tall = ref(false)
/** The picture's width over its height, known once it has loaded. The card is sized from it so it hugs the picture. */
const ratio = ref(0)
function loaded(e: Event) {
  const img = e.target as HTMLImageElement
  if (img.naturalHeight) ratio.value = img.naturalWidth / img.naturalHeight
}
/** As wide as the chat allows, but no wider than a picture of this shape can be at 70% of the window's height. */
const cardStyle = computed(() => {
  const of = props.stage ?? (props.artifact.kind === 'image' ? shape.value : 0)
  return of ? { width: `min(100%, calc(70vh * ${of}))` } : {}
})
/** A reopened chat's picture, sound or video that hasn't been fetched yet. */
const later = computed(() => ('later' in props.artifact ? props.artifact.later : undefined))
/** Until it has loaded, the shape its size says, so it takes the room it will need. */
const shape = computed(() => {
  const { width, height } = later.value ?? {}
  return ratio.value || (width && height ? width / height : 0)
})
const copied = ref(false)

const src = computed(() => (props.artifact.kind === 'image' ? `data:${props.artifact.mediaType};base64,${props.artifact.data}` : ''))
const appearance = useAppearance()
const srcdoc = computed(() => {
  // The theme's variables are read from the page, which Vue can't see change. The same
  // text as before leaves the frame alone; new colors load it again.
  void appearance.revision
  return props.artifact.kind === 'html' ? pageDocument(props.artifact.html, scrollColors()) : ''
})

// A gallery changes what the card shows.
watch(
  () => props.artifact.id,
  () => {
    ratio.value = 0
    wanted.value = 0
    tall.value = false
  },
)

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
  if (props.open) return props.open()
  if (props.artifact.kind !== 'html') return
  const { html, title } = props.artifact
  useViewer().open({ title: title || 'Page', owner: 'tinkr', size: 'fill', mount: (el) => mountPage(el, html, title, () => useViewer().close('tinkr')) })
}

/**
 * A video plays from a blob URL rather than a data URL: a long base64 string in `src` is
 * slow to seek in. Made when the data is there (a reopened chat's comes later) and released with the card.
 */
const mediaSrc = ref('')
const release = () => mediaSrc.value && URL.revokeObjectURL(mediaSrc.value)
watch(
  () => (props.artifact.kind === 'video' ? props.artifact.data : ''),
  (data) => {
    release()
    mediaSrc.value = data && props.artifact.kind === 'video' ? blobUrl(data, props.artifact.mediaType) : ''
  },
  { immediate: true },
)
onBeforeUnmount(release)
function blobUrl(base64: string, type: string) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  return URL.createObjectURL(new Blob([bytes], { type }))
}

const body = ref<HTMLElement>()
const near = useNearView(body)
const video = ref<HTMLVideoElement>()
/** Only what was paused from here is started again: a video the user paused stays paused. */
let paused = false
watch(near, (isNear) => {
  const el = video.value
  if (!el) return
  if (!isNear && !el.paused) {
    el.pause()
    paused = true
  } else if (isNear && paused) {
    paused = false
    void el.play().catch(() => {})
  }
})

// The clipboard takes PNG pictures only.
const canCopy = computed(() => props.artifact.kind === 'image' && props.artifact.mediaType === 'image/png' && typeof ClipboardItem !== 'undefined')

/** Show the picture large, over the panels (see ViewerOverlay.vue). */
function enlarge() {
  if (props.open) return props.open()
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
  <SoundList v-if="artifact.kind === 'audio' && !stage" :sounds="[artifact]" />
  <figure v-else class="artifact" :style="cardStyle" data-tk-part="chat.artifact" :data-tk-kind="artifact.kind" data-testid="artifact">
    <div ref="body" class="body" :class="{ staged: stage }" :style="stage ? { aspectRatio: stage } : {}">
      <div v-if="later" class="later" :class="artifact.kind" :style="stage || artifact.kind === 'audio' ? {} : { aspectRatio: shape || 16 / 9 }" role="status">
        {{ later.failed ? "Couldn't load this" : 'Loading…' }}
      </div>
      <button v-else-if="artifact.kind === 'image'" :key="artifact.id" class="picture" title="View larger" aria-label="View the picture larger" @click="enlarge">
        <img :src="src" :alt="artifact.title" @load="loaded" />
      </button>
      <SoundRow v-else-if="artifact.kind === 'audio'" :key="artifact.id" :sound="artifact" />
      <video v-else-if="artifact.kind === 'video'" :key="artifact.id" ref="video" class="video" controls autoplay loop muted playsinline :src="mediaSrc" :aria-label="artifact.title" />
      <iframe
        v-else-if="near"
        :key="artifact.id"
        ref="frame"
        class="page"
        :style="stage ? {} : { height: `${pageHeight(wanted, tall)}px` }"
        sandbox="allow-scripts"
        referrerpolicy="no-referrer"
        :srcdoc="srcdoc"
        :title="artifact.title"
      />
      <div v-else class="page" :style="stage ? {} : { height: `${pageHeight(wanted, tall)}px` }" />
    </div>
    <figcaption>
      <span class="title" :title="'savedTo' in artifact && artifact.savedTo ? `${artifact.title}, saved as ${artifact.savedTo}` : artifact.title">{{ artifact.title }}</span>
      <span v-if="!stage && (artifact.kind === 'image' || artifact.kind === 'video') && artifact.savedTo" class="saved" :title="artifact.savedTo">saved as {{ artifact.savedTo }}</span>
      <span class="spacer" />
      <slot name="nav" />
      <button v-if="!stage && artifact.kind === 'html' && wanted > PAGE_HEIGHTS.fit" class="tk-icon-button copy" :title="tall ? 'Shorter' : 'Taller'" :aria-label="tall ? 'Shorter' : 'Taller'" :aria-pressed="tall" @click="tall = !tall">
        <AppIcon :icon="{ path: tall ? UI_ICONS.shorter : UI_ICONS.taller }" :size="14" />
      </button>
      <button v-if="artifact.kind === 'html'" class="tk-icon-button copy" data-testid="expand-page" title="Expand" aria-label="Expand the page" @click="expand">
        <AppIcon :icon="{ path: UI_ICONS.expand }" :size="14" />
      </button>
      <SoundVolume v-if="artifact.kind === 'audio'" />
      <button v-if="canCopy" :disabled="!!later" class="tk-icon-button copy" :title="copied ? 'Copied' : 'Copy the picture'" :aria-label="copied ? 'Copied' : 'Copy the picture'" @click="copyImage">
        <AppIcon :icon="{ path: copied ? UI_ICONS.check : UI_ICONS.copy }" :size="14" />
      </button>
      <KeepMenu :artifact="artifact" />
    </figcaption>
  </figure>
</template>

<style scoped>
.artifact { margin: 0 auto; min-width: 0; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); overflow: hidden; }
.picture { display: block; width: 100%; padding: 0; border: 0; background: var(--tk-code-bg); cursor: zoom-in; }
/* The card is already the picture's shape (see `cardStyle`), so the picture just fills it: no bands around it. */
.picture img { display: block; width: 100%; height: auto; }
.later { display: flex; align-items: center; justify-content: center; width: 100%; max-height: 70vh; background: var(--tk-code-bg); color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.later.audio { height: 70px; }
.video { display: block; width: 100%; max-height: 70vh; background: var(--tk-code-bg); }
.page { display: block; width: 100%; border: 0; background: var(--tk-surface); }
figcaption { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; min-width: 0; padding: 4px 8px; font-size: calc(12px * var(--tk-text-scale)); color: var(--tk-text-muted); border-top: 1px solid var(--tk-border); }
.title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text); }
.saved { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--tk-font-mono); }
.spacer { flex: 1; }
.copy { min-width: 24px; height: 24px; }
/* A gallery's card keeps one shape; what doesn't match it is centred inside. */
.body.staged { container-type: inline-size; display: flex; align-items: center; justify-content: center; width: 100%; max-height: 70vh; overflow: hidden; background: var(--tk-code-bg); }
.staged .picture { width: 100%; height: 100%; }
.staged .picture img { width: 100%; height: 100%; object-fit: contain; }
.staged .video, .staged .page, .staged .later { width: 100%; height: 100%; }
.staged .sound-row { max-width: 90%; }
/* The caption already names it. */
.staged :deep(.sound-row .name) { display: none; }
</style>
