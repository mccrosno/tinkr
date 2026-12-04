<script setup lang="ts">
// The viewer: something shown large over the panels (not the title bar, so the window
// buttons stay reachable): a picture from the chat, or whatever a plugin draws into it.
// Closes on Escape, a click on the empty space around the content, or the close button,
// and gives the keyboard back to where it was.
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useViewer, type ShownViewer } from '../stores/viewer'

const viewer = useViewer()
const closeButton = ref<HTMLButtonElement>()
const host = ref<HTMLElement>()
let focusBefore: HTMLElement | null = null
let cleanup: (() => void) | null = null

function unmount() {
  const run = cleanup
  cleanup = null
  run?.()
}

watch(
  () => viewer.current,
  async (item: ShownViewer | null, before) => {
    unmount()
    if (!item) {
      if (before) {
        focusBefore?.focus()
        focusBefore = null
      }
      return
    }
    if (!before) focusBefore = document.activeElement instanceof HTMLElement ? document.activeElement : null
    await nextTick() // the content's element exists after this
    // Something may have replaced or closed it while waiting.
    if (viewer.current !== item || !host.value) return
    const result = item.mount(host.value)
    if (typeof result === 'function') cleanup = result
    if (!before) closeButton.value?.focus()
  },
  { flush: 'post' },
)
onBeforeUnmount(unmount)

function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  e.preventDefault()
  e.stopPropagation()
  viewer.close()
}
</script>

<template>
  <div
    v-if="viewer.current"
    class="viewer"
    data-tk-part="viewer"
    data-tk-floating
    role="dialog"
    aria-modal="true"
    :aria-label="viewer.current.title"
    data-testid="viewer"
    @keydown="onKeydown"
    @click.self="viewer.close()"
  >
    <header>
      <span class="title">{{ viewer.current.title }}</span>
      <span v-if="viewer.current.note" class="note" :title="viewer.current.note">{{ viewer.current.note }}</span>
      <span class="spacer" />
      <button ref="closeButton" class="tk-button" aria-label="Close" @click="viewer.close()">Close</button>
    </header>
    <!-- A click on the empty space around the content closes it; the content itself doesn't. -->
    <div class="stage" @click.self="viewer.close()">
      <!-- `:key`: a replacement gets a fresh element, so nothing of the old content is left in it. -->
      <div :key="viewer.current.id" ref="host" class="content" :class="viewer.current.size" data-tk-part="viewer.content" />
    </div>
  </div>
</template>

<style scoped>
.viewer { position: absolute; inset: 0; z-index: 50; display: flex; flex-direction: column; background: color-mix(in srgb, var(--tk-bg) 88%, transparent); backdrop-filter: blur(6px); }
header { display: flex; align-items: center; gap: 10px; min-width: 0; padding: 8px 12px; color: var(--tk-text-muted); font-size: 13px; }
.title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text); }
.note { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--tk-font-mono); }
.spacer { flex: 1; }
/* `min-height: 0` lets the stage shrink below its content, so the content's percentages have a size to measure. */
.stage { flex: 1; min-height: 0; min-width: 0; display: flex; align-items: center; justify-content: center; padding: 0 16px 16px; }
.content { min-width: 0; min-height: 0; }
.content.fill { width: 100%; height: 100%; overflow: auto; border-radius: var(--tk-radius); background: var(--tk-surface); }
.content.fit { max-width: 100%; max-height: 100%; overflow: auto; }
</style>
