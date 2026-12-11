<script setup lang="ts">
// The Window view panel: another window, watched live (Blender or a running game, say).
// The user picks it in the system's picker. Nothing is sent to that window. Hiding the panel
// keeps watching; closing it stops.
import { prefs } from '../app/preferences'
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { UI_ICONS } from '../builtins/icons'
import { canPan, clampView, fitView, isFit, panBy, toggleZoom, wheelFactor, zoomAt, type Size, type View } from '../app/pictureZoom'
import { openAnother } from '../app/panelInstances'
import { startedSharing } from '../capture/sharing'
import { addCaptureView } from '../capture/views'
import type { CaptureApi, CaptureSession } from '../plugins/api'
import { useLayout } from '../stores/layout'
import { imageItem, useViewer } from '../stores/viewer'
import ActionSlot from './ActionSlot.vue'
import AppIcon from './AppIcon.vue'
import PopupBox from './PopupBox.vue'

// `panel` is this copy's id: Window view can be open more than once.
const props = defineProps<{ capture: CaptureApi; panel: string }>()
const layout = useLayout()

const supported = props.capture.supported()
const session = shallowRef<CaptureSession | null>(null)
const video = ref<HTMLVideoElement | null>(null)
const picking = ref(false)
const error = ref('')
/** No picture yet, a while after picking: say so rather than staying blank. */
const silent = ref(false)
let waiting: ReturnType<typeof setTimeout> | undefined
/** Ends this copy's count in the rail icon's dot while it is watching. */
let notSharing: (() => void) | undefined

async function pick() {
  error.value = ''
  picking.value = true
  try {
    const next = await props.capture.pickWindow()
    if (!next) return // the picker was closed: carry on with what's showing
    session.value?.stop()
    session.value = next
    notSharing?.()
    notSharing = startedSharing()
    silent.value = false
    clearTimeout(waiting)
    waiting = setTimeout(() => (silent.value = !video.value?.videoWidth), 5000)
    next.onDidStop(() => {
      if (session.value !== next) return
      clearTimeout(waiting)
      error.value = next.reason && next.reason !== 'stopped' ? next.reason : ''
      session.value = null
      notSharing?.()
      notSharing = undefined
    })
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    picking.value = false
  }
}

const stop = () => session.value?.stop()

// Zooming and panning, with the picture viewer's arithmetic.
const stage = ref<HTMLElement | null>(null)
const source = shallowRef<Size | null>(null)
const area = shallowRef<Size>({ width: 0, height: 0 })
const view2 = shallowRef<View>({ scale: 1, x: 0, y: 0 })
/** Showing the whole window, so it stays whole when the panel or the window changes size. */
const whole = ref(true)
// A window smaller than the panel still fills it, as before: count it as that much larger.
const enlarged = computed(() => {
  const from = source.value
  return prefs.captureEnlarge.get() && from && area.value.width ? Math.max(1, Math.min(area.value.width / from.width, area.value.height / from.height)) : 1
})
const picture = computed<Size | null>(() => source.value && { width: source.value.width * enlarged.value, height: source.value.height * enlarged.value })
const percent = computed(() => Math.round(view2.value.scale * enlarged.value * 100))
const pannable = computed(() => !!picture.value && canPan(view2.value, picture.value, area.value))

function show(next: View) {
  view2.value = next
  whole.value = !picture.value || isFit(next, picture.value, area.value)
}
const fit = () => picture.value && show(fitView(picture.value, area.value))
function zoomBy(factor: number, px = area.value.width / 2, py = area.value.height / 2) {
  if (picture.value) show(zoomAt(view2.value, view2.value.scale * factor, px, py, picture.value, area.value))
}
function move(dx: number, dy: number, from = view2.value) {
  if (picture.value) show(panBy(from, dx, dy, picture.value, area.value))
}
watch([picture, area], () => {
  if (!picture.value) return
  view2.value = whole.value ? fitView(picture.value, area.value) : clampView(view2.value, picture.value, area.value)
})

const at = (e: MouseEvent) => {
  const box = stage.value!.getBoundingClientRect()
  return [e.clientX - box.left, e.clientY - box.top] as const
}
function onWheel(e: WheelEvent) {
  zoomBy(wheelFactor(e.deltaY, e.deltaMode, area.value.height), ...at(e))
}
function onDoubleClick(e: MouseEvent) {
  if (picture.value) show(toggleZoom(view2.value, ...at(e), picture.value, area.value))
}
const drag = shallowRef<{ x: number; y: number; from: View } | null>(null)
function startDrag(e: PointerEvent) {
  if (e.button !== 0 || !pannable.value) return
  stage.value!.setPointerCapture(e.pointerId)
  drag.value = { x: e.clientX, y: e.clientY, from: view2.value }
}
const endDrag = () => (drag.value = null)
function onDrag(e: PointerEvent) {
  if (drag.value) move(e.clientX - drag.value.x, e.clientY - drag.value.y, drag.value.from)
}
const PAN: Record<string, [number, number]> = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }
function onKey(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key === 'Escape' && full.value) {
    full.value = false
    e.preventDefault()
    e.stopPropagation()
    return
  }
  if (e.key === '+' || e.key === '=') zoomBy(1.25)
  else if (e.key === '-' || e.key === '_') zoomBy(1 / 1.25)
  else if (e.key === '0') fit()
  else if (PAN[e.key]) move(...PAN[e.key]!)
  else return
  e.preventDefault()
}

/** The whole panel over the window, under the title bar so the window's buttons stay. */
const full = ref(false)
watch(session, (now) => !now && (full.value = false))

/** This moment of the watched window, at its own size, opened for marking up. */
function markUp() {
  const element = video.value
  if (!element?.videoWidth) return
  const canvas = document.createElement('canvas')
  canvas.width = element.videoWidth
  canvas.height = element.videoHeight
  canvas.getContext('2d')!.drawImage(element, 0, 0)
  const item = imageItem({ src: canvas.toDataURL('image/png'), title: 'Window view' }, 'tinkr')
  full.value = false
  layout.show('chat')
  useViewer().open({ ...item, picture: { ...item.picture!, marking: true } })
}

function measured() {
  const element = video.value
  source.value = element?.videoWidth ? { width: element.videoWidth, height: element.videoHeight } : null
}
const sizes = new ResizeObserver(([entry]) => {
  // Hidden panels measure nothing; keep what was there.
  const { width, height } = entry!.contentRect
  if (width && height) area.value = { width, height }
})
watch(stage, (element) => {
  sizes.disconnect()
  if (element) sizes.observe(element)
})
// Another window starts out whole.
watch(session, () => {
  source.value = null
  whole.value = true
})

const view = addCaptureView(() => {
  if (supported && !picking.value) void pick()
})

const menu = ref<{ x: number; y: number } | null>(null)
const moreButton = ref<HTMLElement>()
function toggleMenu() {
  const r = moreButton.value!.getBoundingClientRect()
  menu.value = menu.value ? null : { x: r.right - 200, y: r.bottom + 4 }
}
function choose(run: () => unknown) {
  menu.value = null
  void run()
}

watch([video, session], ([element, current]) => {
  if (!element) return
  element.srcObject = current?.stream ?? null
  if (current) void play()
})

/** The dock moves panels around in the page, which pauses a video: start it again. */
async function play() {
  try {
    await video.value?.play()
  } catch {
    // It was moved or removed again before it could start.
  }
}

// Closed for good: not just left behind with another chat, which has it floating or in its layout.
watch(
  () => layout.held(props.panel),
  (held) => {
    if (!held) stop()
  },
)
onBeforeUnmount(() => {
  clearTimeout(waiting)
  sizes.disconnect()
  stop()
  notSharing?.()
  view.remove()
})
</script>

<template>
  <Teleport to="body" :disabled="!full">
  <section class="capture" :class="{ full }" data-tk-part="capture" data-testid="capture" @pointerdown.capture="view.use()" @focusin="view.use()">
    <template v-if="session">
      <header class="bar" data-tk-part="capture.toolbar">
        <span class="live" aria-hidden="true" />
        <span v-if="error" class="status error" :title="error">{{ error }}</span>
        <span v-else-if="silent" class="status error" title="No picture has arrived. Try choosing the window again.">No picture has arrived. Try choosing the window again.</span>
        <span v-else class="status">Watching</span>
        <span v-if="source" class="zoom">
          <button type="button" class="tk-icon-button step" :disabled="whole" aria-label="Zoom out" title="Zoom out (-)" @click="zoomBy(1 / 1.25)">−</button>
          <button type="button" class="tk-chip amount" data-testid="capture-fit" title="Show the whole window (0)" @click="fit">{{ percent }}%</button>
          <button type="button" class="tk-icon-button step" aria-label="Zoom in" title="Zoom in (+)" @click="zoomBy(1.25)">+</button>
        </span>
        <button v-if="source" type="button" class="tk-icon-button" data-testid="capture-markup" title="Mark up a snapshot" aria-label="Mark up a snapshot" @click="markUp">
          <AppIcon :icon="{ path: UI_ICONS.pencil }" :size="16" />
        </button>
        <button type="button" class="tk-icon-button" data-testid="capture-full" :title="full ? 'Back to the panel (Esc)' : 'Fill the window'" :aria-label="full ? 'Back to the panel' : 'Fill the window'" @click="full = !full">
          <AppIcon :icon="{ path: full ? UI_ICONS.narrow : UI_ICONS.widen }" :size="16" />
        </button>
        <ActionSlot slot-name="capture.toolbar" />
        <button class="tk-icon-button" data-testid="capture-stop" title="Stop watching" aria-label="Stop watching" @click="stop">
          <AppIcon :icon="{ path: UI_ICONS.stop }" />
        </button>
        <button ref="moreButton" class="tk-icon-button" data-testid="capture-more" title="More" aria-label="More" aria-haspopup="menu" @click="toggleMenu">
          <AppIcon :icon="{ path: UI_ICONS.more }" />
        </button>
      </header>
      <PopupBox v-if="menu" :x="menu.x" :y="menu.y" :anchor="moreButton" label="Window view" @close="menu = null">
        <button class="tk-menu-item" data-tk-part="menu.item" role="menuitem" data-testid="capture-change" :disabled="picking" @click="choose(pick)">Change window</button>
        <button class="tk-menu-item" data-tk-part="menu.item" role="menuitem" data-testid="capture-another" title="Open another Window view beside this one" @click="choose(() => openAnother(panel))">Add view</button>
      </PopupBox>
      <div
        ref="stage"
        class="view"
        :class="{ pannable, dragging: drag }"
        data-tk-part="capture.view"
        tabindex="0"
        aria-label="The watched window. Plus and minus zoom, arrows move, 0 shows all of it."
        @wheel.prevent="onWheel"
        @dblclick="onDoubleClick"
        @pointerdown="startDrag"
        @pointermove="onDrag"
        @pointerup="endDrag"
        @pointercancel="endDrag"
        @keydown="onKey"
      >
        <video
          ref="video"
          autoplay
          muted
          playsinline
          :style="picture && { width: `${picture.width}px`, height: `${picture.height}px`, transform: `translate(${view2.x}px, ${view2.y}px) scale(${view2.scale})` }"
          @pause="play"
          @loadedmetadata="measured"
          @resize="measured(), (silent = false)"
        />
      </div>
    </template>
    <div v-else class="idle">
      <template v-if="supported">
        <p>Watch another window here while you work, such as a 3D app or a running game.</p>
        <button class="tk-button" data-testid="capture-pick" :disabled="picking" @click="pick">Choose window</button>
        <p class="note">A minimized window may stop updating.</p>
        <p v-if="error" class="error">{{ error }}</p>
      </template>
      <p v-else>Watching a window isn't supported on this system.</p>
    </div>
  </section>
  </Teleport>
</template>

<style scoped>
.capture { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; font-size: calc(13px * var(--tk-text-scale)); }
.bar { display: flex; align-items: center; gap: 4px; min-width: 0; padding: 6px 6px 8px; border-bottom: 1px solid var(--tk-border); }
.live { flex: none; width: 7px; height: 7px; margin: 0 2px 0 4px; border-radius: 50%; background: var(--tk-ok); }
.status { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text-muted); }
.view { flex: 1; min-height: 0; min-width: 0; position: relative; overflow: hidden; touch-action: none; user-select: none; }
.view.pannable { cursor: grab; }
.view.dragging { cursor: grabbing; }
/* Until its size is known it just fills the view. */
video { position: absolute; top: 0; left: 0; width: 100%; height: 100%; max-width: none; object-fit: contain; transform-origin: 0 0; }
.zoom { flex: none; display: flex; align-items: center; gap: 2px; margin-right: 4px; }
.amount { min-width: 48px; justify-content: center; font-variant-numeric: tabular-nums; cursor: pointer; }
.capture { container-type: inline-size; }
.capture.full { position: fixed; inset: 40px 0 0 0; z-index: 60; background: var(--tk-bg); }
@container (max-width: 260px) { .step { display: none; } }
.idle { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; align-items: center; justify-content: safe center; gap: 10px; padding: 16px; text-align: center; color: var(--tk-text-muted); }
.idle p { margin: 0; max-width: 320px; }
.note { font-size: calc(12px * var(--tk-text-scale)); }
.error { color: var(--tk-danger); font-size: calc(12px * var(--tk-text-scale)); overflow-wrap: anywhere; }
.status.error { color: var(--tk-danger); overflow-wrap: normal; }
</style>
