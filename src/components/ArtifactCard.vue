<script setup lang="ts">
// Something Claude showed in the chat: a picture (a screenshot, or an image file from the
// project), a sound file (played right here, with the webview's own controls) or a small
// page. A page is drawn in an iframe that is sandboxed (its own origin, so it can't reach
// Tinkr or the user's files) and under a content policy that lets it run scripts and styles
// but load nothing from outside.
import { computed, onBeforeUnmount, ref } from 'vue'
import type { Artifact } from '../agent/types'
import { COPIED_MS } from '../chat/copy'
import { useNotifications } from '../stores/notifications'
import { imageItem, useViewer } from '../stores/viewer'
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
const cardStyle = computed(() => (props.artifact.kind === 'image' && ratio.value ? { width: `min(100%, calc(70vh * ${ratio.value}))` } : {}))
const copied = ref(false)

/** Inline scripts and styles, and pictures and fonts embedded as data: nothing else loads, and nothing can be sent out. */
const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data:"

const src = computed(() => (props.artifact.kind === 'image' ? `data:${props.artifact.mediaType};base64,${props.artifact.data}` : ''))
// The policy comes first, so a page can't loosen it (a second policy can only tighten).
const srcdoc = computed(() => (props.artifact.kind === 'html' ? `<meta http-equiv="Content-Security-Policy" content="${POLICY}">${props.artifact.html}` : ''))

/**
 * A sound or video plays from a blob URL rather than a data URL: a long base64 string in `src` is
 * slow to seek in. Made once (an artifact never changes) and released with the card.
 */
const mediaSrc = props.artifact.kind === 'audio' || props.artifact.kind === 'video' ? blobUrl(props.artifact.data, props.artifact.mediaType) : ''
onBeforeUnmount(() => mediaSrc && URL.revokeObjectURL(mediaSrc))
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
    <button v-if="artifact.kind === 'image'" class="picture" title="View larger" aria-label="View the picture larger" @click="enlarge">
      <img :src="src" :alt="artifact.title" @load="loaded" />
    </button>
    <audio v-else-if="artifact.kind === 'audio'" class="sound" controls preload="metadata" :src="mediaSrc" :aria-label="artifact.title" />
    <video v-else-if="artifact.kind === 'video'" class="video" controls autoplay loop muted playsinline :src="mediaSrc" :aria-label="artifact.title" />
    <iframe
      v-else
      class="page"
      :class="{ tall }"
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
      <button v-if="artifact.kind === 'html'" class="tk-button small" @click="tall = !tall">{{ tall ? 'Shorter' : 'Taller' }}</button>
      <button v-if="canCopy" class="tk-button small icon-only" :aria-label="copied ? 'Copied' : 'Copy the picture'" @click="copyImage">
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
.video { display: block; width: 100%; max-height: 70vh; background: var(--tk-code-bg); }
/* The player is the card: as wide as the chat, its height the webview's own. */
.sound { display: block; width: 100%; min-width: 0; padding: 8px; box-sizing: border-box; background: var(--tk-code-bg); }
.page { display: block; width: 100%; height: 360px; border: 0; background: var(--tk-surface); }
.page.tall { height: 720px; }
figcaption { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 4px 8px; font-size: 12px; color: var(--tk-text-muted); border-top: 1px solid var(--tk-border); }
.title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text); }
.saved { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--tk-font-mono); }
.spacer { flex: 1; }
.small { padding: 1px 6px; font-size: 12px; }
/* An icon alone would sit on the text baseline, above the middle. Square, so a fully rounded theme draws a circle. */
.icon-only { display: inline-flex; flex: none; align-items: center; justify-content: center; width: var(--tk-control-height); padding: 0; }
</style>
