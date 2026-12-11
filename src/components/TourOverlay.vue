<script setup lang="ts">
// A guided tour over the real window: a spotlight around what the step is about, and a
// card saying what it is. Nothing is blocked (the spotlight and the dimming let clicks
// through), so the user can try things while the tour is up.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useTour } from '../stores/tour'
import { placeCard, type Box } from '../tour/place'
import { PENDING_CARDS } from '../ui/modify'
import { findElements, parseTarget } from '../ui/targets'

const tour = useTour()
const card = ref<HTMLElement>()
const next = ref<HTMLButtonElement>()
const spot = ref<Box | null>(null)
const at = ref<{ x: number; y: number } | null>(null)
const step = computed(() => tour.running?.steps[tour.index])
const last = computed(() => !!tour.running && tour.index === tour.running.steps.length - 1)
const paragraphs = computed(() => step.value?.text.split(/\n\s*\n/) ?? [])

/** What the card moves aside for: an approval Claude is waiting on, and an open menu (which is drawn above it). */
const KEEP_CLEAR = `${PENDING_CARDS}, [data-tk-part~="menu"]`

const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect()
  return { x: r.x, y: r.y, width: r.width, height: r.height }
}

/** What the step points at, as it is now; null if there is nothing of it on screen. */
function targetBox(): Box | null {
  const target = step.value?.target
  if (!target) return null
  try {
    for (const el of findElements(parseTarget(target), document)) {
      const box = boxOf(el)
      if (box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== 'hidden') return box
    }
  } catch {
    // An unknown part name: the step is shown without a spotlight.
  }
  return null
}

const same = (a: object | null, b: object | null) => JSON.stringify(a) === JSON.stringify(b)

// Panels move, cards scroll and menus open under the tour, so it looks again each frame
// while it is up.
let frame = 0
function follow() {
  const box = targetBox()
  if (!same(box, spot.value)) spot.value = box
  const el = card.value
  if (el) {
    const clear = [...document.querySelectorAll(KEEP_CLEAR)].map(boxOf)
    const place = placeCard(box, { width: el.offsetWidth, height: el.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }, clear)
    if (!same(place, at.value)) at.value = place
  }
  frame = requestAnimationFrame(follow)
}

watch(
  () => !!tour.running,
  (on) => {
    cancelAnimationFrame(frame)
    spot.value = at.value = null
    if (on) frame = requestAnimationFrame(follow)
  },
  { immediate: true },
)
// The keyboard goes to Next, so Enter walks through the tour.
watch(
  () => [tour.running, tour.index, !!at.value] as const,
  async ([running, , placed]) => {
    await nextTick()
    if (running && placed) next.value?.focus({ preventScroll: true })
  },
)
onBeforeUnmount(() => cancelAnimationFrame(frame))

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') tour.end()
  else if (e.key === 'ArrowRight') tour.go(tour.index + 1)
  else if (e.key === 'ArrowLeft') tour.go(tour.index - 1)
  else return
  e.preventDefault()
  e.stopPropagation()
}
</script>

<template>
  <Teleport to="body">
    <template v-if="tour.running && step">
      <div v-if="spot" class="spotlight" data-tk-part="tour.spotlight" :style="{ left: `${spot.x - 4}px`, top: `${spot.y - 4}px`, width: `${spot.width + 8}px`, height: `${spot.height + 8}px` }" />
      <div v-else class="dim" />
      <div
        ref="card"
        class="card"
        :class="{ wide: step.image }"
        data-tk-part="tour"
        data-tk-floating
        role="dialog"
        :aria-label="step.title"
        :style="at ? { left: `${at.x}px`, top: `${at.y}px` } : { visibility: 'hidden' }"
        @keydown="onKeydown"
      >
        <div class="top">
          <span class="count">{{ tour.index + 1 }} of {{ tour.running.steps.length }}<template v-if="tour.running.source"> · {{ tour.running.source }}</template></span>
          <button type="button" class="close" aria-label="End the tour" title="End the tour" data-testid="tour-end" @click="tour.end()">×</button>
        </div>
        <h2>{{ step.title }}</h2>
        <p v-for="(p, i) in paragraphs" :key="i">{{ p }}</p>
        <img v-if="step.image" :src="step.image" alt="" />
        <div class="buttons">
          <button v-if="step.action" type="button" class="tk-button action" data-testid="tour-action" @click="tour.act()">{{ step.action.label }}</button>
          <button v-if="tour.index > 0" type="button" class="tk-button" data-testid="tour-back" @click="tour.go(tour.index - 1)">Back</button>
          <button ref="next" type="button" class="tk-button primary" data-testid="tour-next" @click="tour.go(tour.index + 1)">{{ last ? 'Done' : 'Next' }}</button>
        </div>
      </div>
    </template>
  </Teleport>
</template>

<style scoped>
/* Under menus and popups (1001), so what a step opens is usable above the dimming, and
   under notifications (900). */
.spotlight, .dim { position: fixed; z-index: 880; pointer-events: none; }
.dim { inset: 0; background: color-mix(in srgb, #000 45%, transparent); }
.spotlight { border: 2px solid var(--tk-accent); border-radius: var(--tk-radius); box-shadow: 0 0 0 200vmax color-mix(in srgb, #000 45%, transparent); transition: left calc(180ms * var(--tk-motion)), top calc(180ms * var(--tk-motion)), width calc(180ms * var(--tk-motion)), height calc(180ms * var(--tk-motion)); }
.card { position: fixed; z-index: 881; display: flex; flex-direction: column; gap: 8px; width: min(340px, calc(100vw - 20px)); max-height: calc(100vh - 20px); overflow: auto; padding: 12px 14px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-popup); box-shadow: 0 12px 32px color-mix(in srgb, #000 40%, transparent); }
.card.wide { width: min(440px, calc(100vw - 20px)); }
.top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.count { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); }
.close { flex: none; padding: 0 6px; border: 0; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); font-size: calc(16px * var(--tk-text-scale)); cursor: pointer; }
.close:hover { background: var(--tk-surface-2); }
h2 { margin: 0; font-size: calc(14px * var(--tk-text-scale)); }
p { margin: 0; }
img { display: block; width: 100%; height: auto; max-height: 40vh; object-fit: contain; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); }
/* Stuck to the bottom, so Next is in reach when a small window makes the card scroll. */
.buttons { position: sticky; bottom: -12px; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin: -6px -14px -12px; padding: 8px 14px 12px; background: var(--tk-popup); }
.action { margin-right: auto; }
@media (prefers-reduced-motion: reduce) {
  .spotlight { transition: none; }
}
</style>
