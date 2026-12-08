<script setup lang="ts">
// The viewer: something shown large over the panels (not the title bar, so the window
// buttons stay reachable): a picture from the chat, or whatever a plugin draws into it.
// Closes on Escape, a click on the empty space around the content, or the close button,
// and gives the keyboard back to where it was. A picture can also be marked up: the
// editor (MarkupEditor.vue) then takes the content's place, and only its own buttons and
// Escape lead out of it.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useViewer } from '../stores/viewer'
import { UI_ICONS } from '../builtins/icons'
import MarkupEditor from './MarkupEditor.vue'

const viewer = useViewer()
const root = ref<HTMLElement>()
const host = ref<HTMLElement>()
let focusBefore: HTMLElement | null = null
let cleanup: (() => void) | null = null
/** The item being marked up, by number: a replacement is shown, not marked. */
const markingId = ref<number | null>(null)
const marking = computed(() => !!viewer.current?.picture && viewer.current.id === markingId.value)
/** Counts what has been asked to be shown, so only the latest is mounted. */
let turn = 0

function unmount() {
  const run = cleanup
  cleanup = null
  run?.()
}

watch(
  [() => viewer.current, marking],
  async ([item, isMarking], [before, wasMarking]) => {
    const mine = ++turn
    // The plain view goes while marking: it listens for keys on the window.
    unmount()
    if (!item) {
      markingId.value = null
      if (before) {
        focusBefore?.focus()
        focusBefore = null
      }
      return
    }
    if (!before) focusBefore = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (isMarking) return
    if (item !== before && item.picture?.marking) {
      markingId.value = item.id
      return
    }
    await nextTick() // the content's element exists after this
    // Something may have replaced or closed it while waiting.
    if (mine !== turn || !host.value) return
    const result = item.mount(host.value)
    if (typeof result === 'function') cleanup = result
    // Back from the editor (or it was replaced), the focused element is gone: take the keyboard.
    if (!before || wasMarking) root.value?.focus()
  },
  { flush: 'post' },
)
onBeforeUnmount(unmount)

/** A click on the empty space. Not while marking: a stroke that misses shouldn't lose the view. */
function dismiss() {
  if (!marking.value) viewer.close()
}

/** The picture went into the message box, which has taken the keyboard: leave it there. */
function onAdded() {
  focusBefore = null
  viewer.close()
}

function onKeydown(e: KeyboardEvent) {
  // The editor handles its own Escape.
  if (e.key !== 'Escape' || marking.value) return
  e.preventDefault()
  e.stopPropagation()
  viewer.close()
}
</script>

<template>
  <div
    v-if="viewer.current"
    ref="root"
    tabindex="-1"
    class="viewer"
    :class="{ marking }"
    data-tk-part="viewer"
    data-tk-floating
    role="dialog"
    aria-modal="true"
    :aria-label="viewer.current.title"
    data-testid="viewer"
    @keydown="onKeydown"
    @click.self="dismiss"
  >
    <MarkupEditor
      v-if="marking"
      :key="viewer.current.id"
      :picture="viewer.current.picture!"
      @done="markingId = null"
      @added="onAdded"
    />
    <header v-if="!marking">
      <span class="title">{{ viewer.current.title }}</span>
      <span v-if="viewer.current.note" class="note" :title="viewer.current.note">{{ viewer.current.note }}</span>
      <span class="spacer" />
      <button v-if="viewer.current.picture" type="button" class="tk-icon-button" data-testid="viewer-markup" title="Mark up" aria-label="Mark up" @click="markingId = viewer.current.id">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="UI_ICONS.pencil" /></svg>
      </button>
      <button type="button" class="tk-icon-button" title="Close (Esc)" aria-label="Close" @click="viewer.close()">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="UI_ICONS.close" /></svg>
      </button>
    </header>
    <!-- A click on the empty space around the content closes it; the content itself doesn't. -->
    <div v-if="!marking" class="stage" @click.self="viewer.close()">
      <!-- `:key`: a replacement gets a fresh element, so nothing of the old content is left in it. -->
      <div :key="viewer.current.id" ref="host" class="content" :class="viewer.current.size" data-tk-part="viewer.content" />
    </div>
  </div>
</template>

<style scoped>
.viewer { position: absolute; inset: 0; z-index: 50; display: flex; flex-direction: column; background: color-mix(in srgb, var(--tk-bg) 88%, transparent); backdrop-filter: blur(6px); outline: none; }
/* Solid while marking: the canvas redraws often, and blurring behind it would cost each time. */
.viewer.marking { background: var(--tk-bg); backdrop-filter: none; }
header { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 6px 8px 6px 12px; color: var(--tk-text-muted); font-size: 13px; }
.title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text); }
.note { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--tk-font-mono); }
.spacer { flex: 1; }
header svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
/* `min-height: 0` lets the stage shrink below its content, so the content's percentages have a size to measure. */
.stage { flex: 1; min-height: 0; min-width: 0; display: flex; align-items: center; justify-content: center; padding: 0 16px 16px; }
.content { min-width: 0; min-height: 0; }
.content.fill { width: 100%; height: 100%; overflow: auto; border-radius: var(--tk-radius); background: var(--tk-surface); }
.content.fit { max-width: 100%; max-height: 100%; overflow: auto; }
</style>
