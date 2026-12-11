<script setup lang="ts">
// The picture at the top of the What's new card. Blocks like the logo's rearrange behind
// it, and the logo puts itself together, turns a quarter and does it again another way.
// It is always Tinkr's own mark, never a theme's icon: the card is about Tinkr. Colors and
// corners follow the theme. With animations off it is the finished logo on still blocks.
//
// The pieces are moved from here rather than by CSS transitions, which not every webview
// runs on an SVG rectangle's size and place.
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { MARK_INSET, MARK_LETTER, MARK_LETTER_COLOR, MARK_PANE_COLOR, MARK_RADIUS, MARK_SCALE, MARK_SIZE, MARK_TILE_COLOR } from '../theme/mark'
import { COLS, JOINED_STEM, ROWS, SHADES, START, drag, ease, mix, turnBox, type Box, type Layout } from '../tour/heroArt'
import { BUILDS, RESETS } from '../tour/heroRoutes'

const LOGO = BUILDS[0][BUILDS[0].length - 1]
/** The pieces sit this far inside the square the mark's letter is drawn on. */
const OFFSET = 48
const shade = (percent: number) => `color-mix(in srgb, var(--tk-accent) ${percent}%, ${MARK_TILE_COLOR})`
const MOVING = [58, 44, 70, 36, 50].map(shade)
const FINAL = [MARK_LETTER_COLOR, MARK_LETTER_COLOR, MARK_PANE_COLOR, MARK_PANE_COLOR, MARK_PANE_COLOR]

const root = ref<HTMLElement>()
const blocks = ref<Box[]>(START.map((b) => [...b] as Box))
const boxes = ref<Layout>(LOGO)
const colors = ref<string[]>(FINAL)
const angle = ref(0)
/** The finished letter is showing. */
const letter = ref(true)
/** The letter is solid, so the two pieces under it are dropped. */
const covered = ref(true)
const glow = ref(false)

let gone = false
/** The user's --tk-motion: how long everything takes, 0 for no movement. */
let motion = 1
let ticker: ReturnType<typeof setInterval> | undefined

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms * motion))

/** Call `draw` each frame with 0 to 1, over `ms`. */
function tween(ms: number, draw: (t: number) => void): Promise<void> {
  return new Promise((done) => {
    let start: number | undefined
    const frame = (now: number) => {
      if (gone) return done()
      start ??= now
      const t = Math.min(1, (now - start) / (ms * motion))
      draw(t)
      if (t < 1) requestAnimationFrame(frame)
      else done()
    }
    requestAnimationFrame(frame)
  })
}

function move(to: Layout, ms: number) {
  const from = boxes.value
  return tween(ms, (t) => (boxes.value = to.map((box, i) => mix(from[i], box, ease(t)))))
}

async function build(n: number) {
  const path = BUILDS[n]
  for (let i = 1; i < path.length && !gone; i++) {
    if (i === path.length - 1) colors.value = FINAL
    await move(path[i], 560)
    await wait(20)
  }
  await move([LOGO[0], JOINED_STEM, ...LOGO.slice(2)], 280)
  // The letter fades in over solid pieces, so nothing dims; only then are they dropped.
  letter.value = true
  glow.value = true
  await wait(280)
  covered.value = true
  await wait(320)
  glow.value = false
}

/** Apart again while the pieces turn a quarter, which lands on the start of the next build. */
async function turnAway(n: number) {
  const path = RESETS[n]
  covered.value = false
  letter.value = false
  const turning = tween(330 * (path.length - 1), (t) => (angle.value = 90 * ease(t)))
  for (let i = 1; i < path.length && !gone; i++) {
    if (i === 1) colors.value = MOVING
    await move(path[i], 330)
  }
  await turning
  // Dropping the turn and putting the pieces where it left them looks the same.
  angle.value = 0
  boxes.value = path[path.length - 1].map(turnBox)
}

async function play() {
  boxes.value = BUILDS[0][0]
  colors.value = MOVING
  letter.value = false
  covered.value = false
  await wait(500)
  for (let n = 0; !gone; n = (n + 1) % BUILDS.length) {
    await build(n)
    await wait(6000)
    if (gone) return
    await turnAway(n)
    await wait(150)
  }
}

onMounted(() => {
  const set = parseFloat(getComputedStyle(root.value!).getPropertyValue('--tk-motion'))
  motion = Number.isFinite(set) ? set : 1
  if (motion <= 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  ticker = setInterval(() => drag(blocks.value), 2100 * motion)
  void play()
})

onBeforeUnmount(() => {
  gone = true
  clearInterval(ticker)
})

/** A block's place, in cells, as CSS: 6px between blocks, none at the edges. */
const place = ([x, y, w, h]: Box, i: number) => ({
  left: `calc(${x / COLS} * (100% + 6px))`,
  top: `calc(${y / ROWS} * (100% + 6px))`,
  width: `calc(${w / COLS} * (100% + 6px) - 6px)`,
  height: `calc(${h / ROWS} * (100% + 6px) - 6px)`,
  background: shade(SHADES[i]),
})
</script>

<template>
  <div ref="root" class="art" aria-hidden="true">
    <div class="blocks">
      <span v-for="(block, i) in blocks" :key="i" class="block" data-tk-part="whatsNew.block" :style="place(block, i)" />
    </div>
    <span class="shade" />
    <span class="light" />
  </div>
  <span class="badge" :class="{ glow }" data-tk-part="whatsNew.logo" aria-hidden="true">
    <svg width="66" height="66" :viewBox="`0 0 ${MARK_SIZE} ${MARK_SIZE}`">
      <rect :width="MARK_SIZE" :height="MARK_SIZE" :rx="MARK_RADIUS" :style="{ fill: MARK_TILE_COLOR }" />
      <g :transform="`translate(${MARK_INSET} ${MARK_INSET}) scale(${MARK_SCALE})`">
        <g :transform="`rotate(${angle} ${MARK_SIZE / 2} ${MARK_SIZE / 2})`">
          <rect
            v-for="([x, y, width, height], i) in boxes"
            :key="i"
            class="piece"
            rx="28"
            :x="x + OFFSET"
            :y="y + OFFSET"
            :width="width"
            :height="height"
            :style="{ fill: colors[i], opacity: covered && i < 2 ? 0 : 1 }"
          />
          <path class="letter" :d="MARK_LETTER" :style="{ fill: MARK_LETTER_COLOR, opacity: letter ? 1 : 0 }" />
        </g>
      </g>
    </svg>
  </span>
</template>

<style scoped>
.art { position: absolute; inset: 0; isolation: isolate; background: var(--tk-solid-bg, var(--tk-bg)); }
.blocks { position: absolute; inset: 6px; }
.block { position: absolute; border-radius: calc(var(--tk-radius-card) / 2); transition: left calc(1.4s * var(--tk-motion)) cubic-bezier(0.65, 0, 0.25, 1), top calc(1.4s * var(--tk-motion)) cubic-bezier(0.65, 0, 0.25, 1), width calc(1.4s * var(--tk-motion)) cubic-bezier(0.65, 0, 0.25, 1), height calc(1.4s * var(--tk-motion)) cubic-bezier(0.65, 0, 0.25, 1); }
/* Shade right behind the logo, so it stands clear of the blocks, and a soft light over both. */
.shade, .light { position: absolute; inset: 0; pointer-events: none; }
.shade { background: radial-gradient(26% 75% at 50% 52%, color-mix(in srgb, var(--tk-solid-bg, var(--tk-bg)) 75%, transparent), transparent 100%); }
.light { mix-blend-mode: screen; background: radial-gradient(46% 95% at 50% 30%, var(--hero-light, color-mix(in srgb, var(--tk-accent) 38%, transparent)), transparent 100%); animation: breathe calc(5s * var(--tk-motion-loop)) ease-in-out infinite alternate; }
/* The logo's shadow and its glow are two layers that only fade. Blending one filter into
   the other shows black until the last frame when the color comes from color-mix. */
.badge { position: relative; display: flex; }
.badge svg { position: relative; z-index: 1; }
.badge::before, .badge::after { content: ''; position: absolute; inset: 0; border-radius: 14px; transition: opacity calc(0.6s * var(--tk-motion)) ease-in-out; }
.badge::before { box-shadow: 0 6px 16px var(--hero-shadow, #0009); }
.badge::after { box-shadow: 0 0 14px 2px color-mix(in srgb, var(--tk-accent) var(--hero-glow, 75%), transparent); opacity: 0; }
.badge.glow::before { opacity: 0; }
.badge.glow::after { opacity: 1; }
.piece { transition: fill calc(0.56s * var(--tk-motion)); }
.letter { transition: opacity calc(0.25s * var(--tk-motion)); }
@keyframes breathe { from { opacity: 0.6; } to { opacity: 0.9; } }
@media (prefers-reduced-motion: reduce) {
  .light { animation: none; }
}
/* Light themes: a white light, much lighter shadows and a quieter glow. The same two ways
   tokens.css decides a theme is light. */
:global(:root[data-tk-scheme='light'] [data-tk-part='whatsNew.hero']) { --hero-light: #ffffff8c; --hero-shadow: #0000002b; --hero-glow: 65%; }
@media (prefers-color-scheme: light) {
  :global(:root:not([data-tk-scheme='dark']) [data-tk-part='whatsNew.hero']) { --hero-light: #ffffff8c; --hero-shadow: #0000002b; --hero-glow: 65%; }
}
</style>
