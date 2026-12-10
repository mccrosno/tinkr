<script setup lang="ts">
// A color: a button showing the current one, and Tinkr's own popup to change it, in
// place of the system's color dialog (which ignores the theme). The color is saved when
// a drag ends, not on every step of it, so a plugin isn't told hundreds of times.
import { computed, onBeforeUnmount, ref } from 'vue'
import { hexToHsv, hsvToHex, parseHex, type Hsv } from '../../app/color'
import { useColorExtras } from '../../stores/colorExtras'
import PopupBox from '../PopupBox.vue'
import ColorModeHost from './ColorModeHost.vue'

// `id` and `aria-describedby` from the setting row belong on the button.
defineOptions({ inheritAttrs: false })

const props = defineProps<{ value: string; label: string }>()
const emit = defineEmits<{ pick: [value: string] }>()

/** Quick choices. These are values to pick from, not part of Tinkr's look. */
const SWATCHES = ['#e5484d', '#f76b15', '#e0a100', '#46a758', '#12a594', '#0ea5e9', '#3b82f6', '#8b5cf6', '#d6409f', '#ffffff', '#8b8d98', '#000000']

const extras = useColorExtras()
/** Tinkr's swatches, then each plugin's group. */
const groups = computed(() => [{ key: '', title: '', colors: SWATCHES.map((color) => ({ color, name: color })) }, ...extras.swatches])
/** The plugin's mode showing, or null for the square and hue slider. */
const mode = computed(() => extras.modes.find((m) => m.key === extras.chosen) ?? null)

const button = ref<HTMLButtonElement>()
const at = ref<{ x: number; y: number } | null>(null)
const picked = ref<Hsv>({ h: 0, s: 0, v: 0 })
const color = computed(() => hsvToHex(picked.value))
/** What's shown on the button: the color being picked while the popup is open. */
const shown = computed(() => (at.value ? color.value : props.value.toLowerCase()))

function open() {
  picked.value = hexToHsv(props.value)
  const r = button.value!.getBoundingClientRect()
  at.value = { x: r.right - 232, y: r.bottom + 4 }
}
function commit() {
  if (at.value && color.value !== props.value.toLowerCase()) emit('pick', color.value)
}
function close() {
  commit() // a drag or key press the popup closed in the middle of
  at.value = null
}
const toggle = () => (at.value ? close() : open())
onBeforeUnmount(commit)

function choose(hex: string) {
  show(hex)
  commit()
}
/** A grey has no hue of its own: keep the slider where it is. */
function show(hex: string) {
  const next = hexToHsv(hex)
  picked.value = next.s === 0 ? { ...next, h: picked.value.h } : next
}
function typed(e: Event) {
  const hex = parseHex((e.target as HTMLInputElement).value)
  if (!hex) return
  show(hex)
  commit()
}
function fromMode(hex: string, dragging: boolean) {
  show(hex)
  if (!dragging) commit()
}
/** Only a full six digits applies while typing; three wait for Enter or leaving the box. */
function typing(e: Event) {
  if (/^#?[0-9a-f]{6}$/i.test((e.target as HTMLInputElement).value.trim())) typed(e)
}

const unit = (n: number) => Math.min(1, Math.max(0, n))
/** Follow the pointer over `el` until it lets go. */
function drag(e: PointerEvent, move: (x: number, y: number) => void) {
  if (e.button !== 0) return
  const el = e.currentTarget as HTMLElement
  const apply = (at: PointerEvent) => {
    const r = el.getBoundingClientRect()
    move(unit((at.clientX - r.left) / r.width), unit((at.clientY - r.top) / r.height))
  }
  const stop = () => {
    el.removeEventListener('pointermove', apply)
    el.removeEventListener('lostpointercapture', stop)
    commit()
  }
  el.setPointerCapture(e.pointerId)
  el.addEventListener('pointermove', apply)
  el.addEventListener('lostpointercapture', stop)
  el.focus()
  e.preventDefault()
  apply(e)
}
const dragArea = (e: PointerEvent) => drag(e, (x, y) => (picked.value = { ...picked.value, s: x, v: 1 - y }))

const STEPS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }
function keys(e: KeyboardEvent) {
  const step = STEPS[e.key]
  if (!step) return
  const size = e.shiftKey ? 0.1 : 0.02
  picked.value = { ...picked.value, s: unit(picked.value.s + step[0] * size), v: unit(picked.value.v + step[1] * size) }
  e.preventDefault()
  e.stopPropagation()
  commit()
}
</script>

<template>
  <button ref="button" type="button" v-bind="$attrs" class="color-button" data-tk-part="color" :data-tk-state="at ? 'active' : undefined" aria-haspopup="dialog" :aria-expanded="!!at" :aria-label="`${label}: ${shown}`" @click="toggle">
    <span class="chip" :style="{ background: shown }" />
    <span class="hex">{{ shown }}</span>
  </button>
  <PopupBox v-if="at" v-bind="at" role="dialog" class="color-popup" :label="label" :anchor="button" @close="close">
    <div class="body" data-tk-part="color.popup">
      <div v-if="extras.modes.length" class="tabs" data-tk-part="color.tabs">
        <button type="button" class="tab" data-tk-part="color.tab" :data-tk-state="mode ? undefined : 'active'" :aria-pressed="!mode" @click="extras.chosen = ''">Picker</button>
        <button
          v-for="m in extras.modes"
          :key="m.key"
          type="button"
          class="tab"
          data-tk-part="color.tab"
          :data-tk-state="mode === m ? 'active' : undefined"
          :aria-pressed="mode === m"
          @click="extras.chosen = m.key"
        >{{ m.title }}</button>
      </div>
      <ColorModeHost v-if="mode" :key="mode.id" :mode="mode" :value="color" @set="fromMode" />
      <template v-else>
        <div
          class="area"
          data-tk-part="color.area"
          tabindex="0"
          role="slider"
          aria-label="Saturation and brightness (arrow keys)"
          :aria-valuetext="color"
          :style="{ '--hue': `hsl(${picked.h} 100% 50%)` }"
          @pointerdown="dragArea"
          @keydown="keys"
        >
          <span class="thumb" :style="{ left: `${picked.s * 100}%`, top: `${(1 - picked.v) * 100}%`, background: color }" />
        </div>
        <input
          class="hue"
          data-tk-part="color.hue"
          type="range"
          min="0"
          max="359"
          aria-label="Hue"
          :value="Math.round(picked.h)"
          @input="picked = { ...picked, h: Number(($event.target as HTMLInputElement).value) }"
          @change="commit"
        />
      </template>
      <div v-for="g in groups" :key="g.key" class="group">
        <div v-if="g.title" class="title">{{ g.title }}</div>
        <div class="swatches" data-tk-part="color.swatches">
          <button
            v-for="(s, i) in g.colors"
            :key="i"
            type="button"
            class="swatch"
            data-tk-part="color.swatch"
            :data-tk-state="s.color === color ? 'active' : undefined"
            :style="{ background: s.color }"
            :aria-label="s.name"
            :title="s.name"
            @click="choose(s.color)"
          />
        </div>
      </div>
      <input class="tk-input code" data-tk-part="color.code" type="text" spellcheck="false" maxlength="7" aria-label="Hex code" :value="color" @input="typing" @change="typed" @keydown.enter="typed" />
    </div>
  </PopupBox>
</template>

<style scoped>
.color-button { display: inline-flex; align-items: center; gap: 8px; height: 28px; padding: 0 10px 0 5px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-control); background: var(--tk-bg); cursor: pointer; }
.color-button:hover { border-color: var(--tk-text-muted); }
.chip { width: 18px; height: 18px; flex: none; border-radius: 50%; box-shadow: inset 0 0 0 1px var(--tk-border); }
.hex { font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); color: var(--tk-text-muted); }

/* The popup is moved to the body, out of reach of a scoped rule. */
:global(.color-popup) { width: 232px; padding: 10px; }
.body { display: flex; flex-direction: column; gap: 10px; }
.tabs { display: flex; flex-wrap: wrap; gap: 4px; }
.tab { flex: 1 1 0; min-width: 48px; height: 24px; padding: 0 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-control); background: none; color: var(--tk-text-muted); cursor: pointer; }
.tab[aria-pressed='true'] { background: var(--tk-surface-2); color: var(--tk-text); }
.title { margin-bottom: 6px; font-size: calc(11px * var(--tk-text-scale)); color: var(--tk-text-muted); }
/* The gradients here are the color space itself, so they don't follow the theme. */
.area { position: relative; height: 130px; flex: none; border-radius: var(--tk-radius-sm); background: linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, var(--hue)); cursor: crosshair; touch-action: none; }
.thumb { position: absolute; width: 14px; height: 14px; margin: -7px 0 0 -7px; border: 2px solid #fff; border-radius: 50%; box-shadow: 0 0 0 1px #0006; pointer-events: none; }
.hue { width: 100%; height: 12px; margin: 0; appearance: none; border-radius: 999px; background: linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00); cursor: pointer; }
.hue::-webkit-slider-thumb { appearance: none; width: 14px; height: 14px; border: 2px solid #fff; border-radius: 50%; background: transparent; box-shadow: 0 0 0 1px #0006; }
.hue::-moz-range-thumb { width: 10px; height: 10px; border: 2px solid #fff; border-radius: 50%; background: transparent; box-shadow: 0 0 0 1px #0006; }
.swatches { display: grid; grid-template-columns: repeat(6, 1fr); gap: 7px; justify-items: center; }
.swatch { width: 24px; height: 24px; padding: 0; border: 0; border-radius: 50%; box-shadow: inset 0 0 0 1px var(--tk-border); cursor: pointer; }
.swatch[data-tk-state='active'] { outline: 2px solid var(--tk-accent); outline-offset: 2px; }
.code { width: 100%; font-family: var(--tk-font-mono); text-align: center; }
</style>
