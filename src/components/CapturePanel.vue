<script setup lang="ts">
// The Window view panel: another window, watched live (Blender or a running game, say).
// The user picks it in the system's picker. It's view only. Hiding the panel keeps
// watching; closing it stops.
import { onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { UI_ICONS } from '../builtins/icons'
import { openAnother } from '../app/panelInstances'
import { startedSharing } from '../capture/sharing'
import { addCaptureView } from '../capture/views'
import type { CaptureApi, CaptureSession } from '../plugins/api'
import { useLayout } from '../stores/layout'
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

watch(
  () => layout.state(props.panel),
  (state) => {
    if (state === 'closed') stop()
  },
)
onBeforeUnmount(() => {
  clearTimeout(waiting)
  stop()
  notSharing?.()
  view.remove()
})
</script>

<template>
  <section class="capture" data-tk-part="capture" data-testid="capture" @pointerdown.capture="view.use()" @focusin="view.use()">
    <template v-if="session">
      <header class="bar" data-tk-part="capture.toolbar">
        <span class="live" aria-hidden="true" />
        <span v-if="error" class="status error" :title="error">{{ error }}</span>
        <span v-else-if="silent" class="status error" title="No picture has arrived. Try choosing the window again.">No picture has arrived. Try choosing the window again.</span>
        <span v-else class="status">Watching</span>
        <ActionSlot slot-name="capture.toolbar" />
        <button class="tk-icon-button" data-testid="capture-stop" title="Stop watching" aria-label="Stop watching" @click="stop">
          <AppIcon :icon="{ path: UI_ICONS.stop }" />
        </button>
        <button ref="moreButton" class="tk-icon-button" data-testid="capture-more" title="More" aria-label="More" aria-haspopup="menu" @click="toggleMenu">
          <AppIcon :icon="{ path: UI_ICONS.more }" />
        </button>
      </header>
      <PopupBox v-if="menu" :x="menu.x" :y="menu.y" :anchor="moreButton" label="Window view" @close="menu = null">
        <button class="tk-menu-item" role="menuitem" data-testid="capture-change" :disabled="picking" @click="choose(pick)">Change window</button>
        <button class="tk-menu-item" role="menuitem" data-testid="capture-another" title="Open another Window view beside this one" @click="choose(() => openAnother(panel))">Add view</button>
      </PopupBox>
      <div class="view" data-tk-part="capture.view">
        <video ref="video" autoplay muted playsinline @pause="play" @resize="silent = false" />
      </div>
    </template>
    <div v-else class="idle">
      <template v-if="supported">
        <p>Watch another window here while you work, such as a 3D app or a running game.</p>
        <button class="tk-button" data-testid="capture-pick" :disabled="picking" @click="pick">Choose window</button>
        <p class="note">View only. A minimized window may stop updating.</p>
        <p v-if="error" class="error">{{ error }}</p>
      </template>
      <p v-else>Watching a window isn't supported on this system.</p>
    </div>
  </section>
</template>

<style scoped>
.capture { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; font-size: 13px; }
.bar { display: flex; align-items: center; gap: 4px; min-width: 0; padding: 6px 6px 8px; border-bottom: 1px solid var(--tk-border); }
.live { flex: none; width: 7px; height: 7px; margin: 0 2px 0 4px; border-radius: 50%; background: var(--tk-ok); }
.status { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text-muted); }
.view { flex: 1; min-height: 0; min-width: 0; position: relative; }
video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
.idle { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; align-items: center; justify-content: safe center; gap: 10px; padding: 16px; text-align: center; color: var(--tk-text-muted); }
.idle p { margin: 0; max-width: 320px; }
.note { font-size: 12px; }
.error { color: var(--tk-danger); font-size: 12px; overflow-wrap: anywhere; }
.status.error { color: var(--tk-danger); overflow-wrap: normal; }
</style>
