<script setup lang="ts">
// The card shown after an update: the new version, what's in it, and the way into the
// tour. Also opened by hand ("What's new in Tinkr").
import { computed, nextTick, ref, watch } from 'vue'
import { openUrl } from '@tauri-apps/plugin-opener'
import { RELEASES_PAGE } from '../app/updates'
import { useTour } from '../stores/tour'
import AppLogo from './AppLogo.vue'

const tour = useTour()
const box = ref<HTMLElement>()
const primary = ref<HTMLButtonElement>()
let focusBefore: HTMLElement | null = null

watch(
  () => tour.offer,
  async (offer, before) => {
    if (offer && !before) focusBefore = document.activeElement as HTMLElement | null
    await nextTick()
    if (offer) primary.value?.focus()
    else if (!tour.running) focusBefore?.focus()
  },
  { immediate: true },
)

function onKeydown(e: KeyboardEvent) {
  // Keys stay here: a shortcut shouldn't act on panels behind the card.
  e.stopPropagation()
  if (e.key === 'Escape') {
    e.preventDefault()
    tour.dismissOffer()
  } else if (e.key === 'Tab') {
    const buttons = [...box.value!.querySelectorAll('button')]
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
    e.preventDefault()
    buttons[(i + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus()
  }
}

const sections = computed(() => {
  const release = tour.offer
  if (!release) return []
  return [
    { kind: 'features', title: 'New features', items: release.features },
    { kind: 'enhancements', title: 'Enhancements', items: release.enhancements },
    { kind: 'fixes', title: 'Bug fixes', items: release.fixes },
  ].filter((s) => s.items.length)
})

const notes = () => void openUrl(RELEASES_PAGE).catch(() => {})
</script>

<template>
  <Teleport to="body">
    <div v-if="tour.offer" class="backdrop" data-tk-floating="all" @keydown="onKeydown">
      <div ref="box" class="card" data-tk-part="whatsNew" role="dialog" aria-modal="true" aria-labelledby="tk-whats-new-title">
        <div class="hero" data-tk-part="whatsNew.hero">
          <span class="ring" aria-hidden="true" />
          <span class="ring second" aria-hidden="true" />
          <span class="mark"><AppLogo :size="62" /></span>
          <span class="version">Tinkr {{ tour.offer.version }}</span>
        </div>
        <div class="body">
          <h2 id="tk-whats-new-title">{{ tour.offer.headline }}</h2>
          <div class="changes">
            <section v-for="s in sections" :key="s.kind" data-tk-part="whatsNew.section" :data-tk-kind="s.kind">
              <h3>{{ s.title }}</h3>
              <ul>
                <li v-for="line in s.items" :key="line">{{ line }}</li>
              </ul>
            </section>
          </div>
          <div class="buttons">
            <button type="button" class="link" @click="notes">Release notes</button>
            <button type="button" class="tk-button" data-testid="whats-new-later" @click="tour.dismissOffer()">Not now</button>
            <button ref="primary" type="button" class="tk-button primary" data-testid="whats-new-start" @click="tour.startOffered()">See what's new</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.backdrop { position: fixed; inset: 0; z-index: 890; display: grid; place-items: center; padding: 16px; background: color-mix(in srgb, #000 45%, transparent); }
.card { display: flex; flex-direction: column; width: min(440px, 100%); max-height: 100%; overflow: hidden; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-popup); box-shadow: 0 18px 48px color-mix(in srgb, #000 40%, transparent); animation: rise calc(220ms * var(--tk-motion)) ease-out; }
.hero { position: relative; flex: 0 1000 auto; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; height: 140px; overflow: hidden; background: radial-gradient(120% 90% at 50% 0%, color-mix(in srgb, var(--tk-accent) 38%, transparent), transparent 75%), var(--tk-surface-2); }
.mark { position: relative; display: flex; }
.version { position: relative; padding: 2px 10px; border-radius: 999px; background: var(--tk-popup); font-size: calc(12px * var(--tk-text-scale)); font-weight: 600; }
.ring { position: absolute; width: 180px; height: 180px; border: 1px solid color-mix(in srgb, var(--tk-accent) 45%, transparent); border-radius: 50%; animation: spread calc(3.2s * var(--tk-motion)) ease-out infinite; }
.ring.second { animation-delay: calc(1.6s * var(--tk-motion)); }
/* In a short window the picture gives way first, then the lists scroll: the buttons stay. */
.body { display: flex; flex: 0 1 auto; flex-direction: column; gap: 12px; min-height: 0; padding: 16px 20px; }
h2 { margin: 0; font-size: calc(18px * var(--tk-text-scale)); }
.changes { display: flex; flex-direction: column; gap: 12px; min-height: 0; overflow: auto; }
h3 { margin: 0 0 4px; color: var(--tk-accent); font-size: calc(11px * var(--tk-text-scale)); font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; }
ul { display: flex; flex-direction: column; gap: 3px; margin: 0; padding-left: 18px; color: var(--tk-text-muted); }
.buttons { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; margin-top: 4px; }
.link { margin-right: auto; padding: 0; border: 0; background: none; color: var(--tk-text-muted); text-decoration: underline; cursor: pointer; }
.link:hover { color: var(--tk-text); }
@keyframes rise { from { opacity: 0; transform: translateY(10px); } }
@keyframes spread { from { transform: scale(0.35); opacity: 1; } to { transform: scale(2); opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .card, .ring { animation: none; }
  .ring { display: none; }
}
</style>
