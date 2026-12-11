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

/** Back, Next, Home and End move through a gallery. */
function step(e: KeyboardEvent) {
  const set = viewer.current?.set
  if (!set || e.ctrlKey || e.metaKey || e.altKey || e.target instanceof HTMLInputElement || e.target instanceof HTMLMediaElement) return
  const to = { ArrowLeft: set.index - 1, ArrowRight: set.index + 1, Home: 0, End: set.thumbs.length - 1 }[e.key]
  if (to === undefined) return
  e.preventDefault()
  set.go(to)
  // The focused thumbnail or arrow stays, but make sure the keys keep arriving.
  if (!root.value?.contains(document.activeElement)) root.value?.focus()
}

function onKeydown(e: KeyboardEvent) {
  // The editor handles its own Escape.
  if (marking.value) return
  if (e.key !== 'Escape') return step(e)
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
      <span v-if="viewer.current.set" class="count">{{ viewer.current.set.index + 1 }} / {{ viewer.current.set.thumbs.length }}</span>
      <button v-if="viewer.current.picture" type="button" class="tk-icon-button" data-testid="viewer-markup" title="Mark up" aria-label="Mark up" @click="markingId = viewer.current.id">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="UI_ICONS.pencil" /></svg>
      </button>
      <button type="button" class="tk-icon-button" title="Close (Esc)" aria-label="Close" @click="viewer.close()">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="UI_ICONS.close" /></svg>
      </button>
    </header>
    <!-- A click on the empty space around the content closes it; the content itself doesn't. -->
    <div v-if="!marking" class="stage" :class="{ paged: viewer.current.set }" @click.self="viewer.close()">
      <template v-if="viewer.current.set">
        <button type="button" class="tk-icon-button side back" title="Previous (←)" aria-label="Previous" :aria-disabled="viewer.current.set.index === 0" data-testid="viewer-back" @click="viewer.current.set.go(viewer.current.set.index - 1)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="UI_ICONS.chevronLeft" /></svg>
        </button>
        <button type="button" class="tk-icon-button side next" title="Next (→)" aria-label="Next" :aria-disabled="viewer.current.set.index === viewer.current.set.thumbs.length - 1" data-testid="viewer-next" @click="viewer.current.set.go(viewer.current.set.index + 1)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="UI_ICONS.chevronRight" /></svg>
        </button>
      </template>
      <!-- `:key`: a replacement gets a fresh element, so nothing of the old content is left in it. -->
      <div :key="viewer.current.id" ref="host" class="content" :class="viewer.current.size" data-tk-part="viewer.content" />
    </div>
    <nav v-if="!marking && viewer.current.set" class="thumbs" aria-label="Gallery">
      <button
        v-for="(t, i) in viewer.current.set.thumbs"
        :key="i"
        type="button"
        class="thumb"
        :class="{ on: i === viewer.current.set.index }"
        :title="t.title"
        :aria-label="t.title"
        :aria-current="i === viewer.current.set.index"
        @click="viewer.current.set.go(i)"
      >
        <img v-if="t.src" :src="t.src" alt="" />
        <video v-else-if="t.video" :src="t.video" muted preload="auto" tabindex="-1" />
        <!-- The page itself, drawn small, in the same sandbox as its card. -->
        <iframe v-else-if="t.page" class="mini" sandbox="allow-scripts" referrerpolicy="no-referrer" :srcdoc="t.page" tabindex="-1" aria-hidden="true" />
        <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path :d="t.kind === 'video' ? UI_ICONS.play : t.kind === 'audio' ? UI_ICONS.volumeHigh : t.kind === 'html' ? UI_ICONS.code : t.kind === 'text' || t.kind === 'file' ? UI_ICONS.document : UI_ICONS.image" /></svg>
        <!-- A frame or a small page can look like a screenshot: say which it is. -->
        <span v-if="t.video || t.page" class="badge"><svg viewBox="0 0 24 24" aria-hidden="true"><path :d="t.video ? UI_ICONS.play : UI_ICONS.code" /></svg></span>
      </button>
    </nav>
  </div>
</template>

<style scoped>
.viewer { position: absolute; inset: 0; z-index: 1002;display: flex; flex-direction: column; background: color-mix(in srgb, var(--tk-bg) 88%, transparent); backdrop-filter: blur(6px); outline: none; }
/* Solid while marking: the canvas redraws often, and blurring behind it would cost each time. */
.viewer.marking { background: var(--tk-bg); backdrop-filter: none; }
header { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 6px 8px 6px 12px; color: var(--tk-text-muted); font-size: calc(13px * var(--tk-text-scale)); }
.title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text); }
.note { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--tk-font-mono); }
.spacer { flex: 1; }
header svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
/* `min-height: 0` lets the stage shrink below its content, so the content's percentages have a size to measure. */
.stage { flex: 1; min-height: 0; min-width: 0; display: flex; align-items: center; justify-content: center; padding: 0 16px 16px; }
.content { min-width: 0; min-height: 0; }
.count { font-variant-numeric: tabular-nums; white-space: nowrap; }
.stage.paged { position: relative; padding: 0 48px 4px; }
.side { position: absolute; top: 50%; translate: 0 -50%; min-width: 32px; height: 32px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-control); background: color-mix(in srgb, var(--tk-surface) 88%, transparent); }
.side.back { left: 8px; }
.side.next { right: 8px; }
.side svg, .thumb svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.thumbs { display: flex; flex: none; justify-content: safe center; gap: 6px; padding: 6px 8px 8px; overflow-x: auto; }
.thumb { position: relative; display: flex; flex: none; align-items: center; justify-content: center; width: 72px; height: 44px; padding: 0; border: 2px solid transparent; border-radius: var(--tk-radius-sm); background: var(--tk-surface-2); color: var(--tk-text-muted); overflow: hidden; opacity: 0.7; cursor: pointer; }
.thumb:hover, .thumb.on { opacity: 1; }
.thumb.on { border-color: var(--tk-accent); }
.badge { position: absolute; right: 2px; bottom: 2px; display: flex; padding: 2px; border-radius: min(4px, var(--tk-radius-sm)); background: var(--tk-popup); color: var(--tk-text); }
.thumb .badge svg { width: 10px; height: 10px; }
.thumb img, .thumb video { width: 100%; height: 100%; object-fit: cover; pointer-events: none; }
.mini { position: absolute; top: 0; left: 0; width: 680px; height: 400px; border: 0; background: var(--tk-surface); transform: scale(0.1); transform-origin: top left; pointer-events: none; }
.content.fill { width: 100%; height: 100%; overflow: auto; border-radius: var(--tk-radius); background: var(--tk-surface); }
.content.fit { max-width: 100%; max-height: 100%; overflow: auto; }
</style>
