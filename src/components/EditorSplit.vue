<script setup lang="ts">
// The sides of the editor. Each side has its own tab bar and shows the file in front on it.
// The sides are a tree of rows and columns, the same one the dock uses (layout/tree.ts), so
// they are sized, dragged and dropped the same way: a divider between sides, and a tab
// dragged to a side's edge makes a new side there.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { prefs } from '../app/preferences'
import { arrange, previewDrop, resizer, GROUP_GAP } from '../editor/groups'
import { dropAt, type Box, type Sash } from '../layout/geometry'
import type { DragSource, DropTarget } from '../layout/tree'
import { pluginFileView } from '../editor/fileView'
import { markdownPreview } from '../editor/markdownPreview'
import { useEditor } from '../stores/editor'
import EditorPane from './EditorPane.vue'
import EditorTabs from './EditorTabs.vue'
import MarkdownPreview from './MarkdownPreview.vue'
import PluginFileView from './PluginFileView.vue'

const editor = useEditor()
const view = computed(() => pluginFileView())
const area = ref<HTMLElement>()
const size = ref({ width: 0, height: 0 })
let observer: ResizeObserver | null = null
onMounted(() => {
  observer = new ResizeObserver(() => {
    const el = area.value
    if (el) size.value = { width: el.clientWidth, height: el.clientHeight }
  })
  observer.observe(area.value!)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  endGesture?.()
})

/** Where each side and each divider is. */
const layout = computed(() => arrange(editor.groups, size.value.width, size.value.height, GROUP_GAP))
const sides = computed(() => editor.sides.map((card) => ({ card, box: layout.value.boxes.get(card.id) })))
const place = (b: Box) => ({ left: `${b.x}px`, top: `${b.y}px`, width: `${b.width}px`, height: `${b.height}px` })
const split = computed(() => editor.sides.length > 1)
/** The side with the editor's top-right corner holds the "hide the editor" button. */
const cornerSide = computed(() => {
  let best: { id: string; right: number; top: number } | null = null
  for (const { card, box } of sides.value) {
    if (!box) continue
    const right = box.x + box.width
    if (!best || right > best.right + 1 || (Math.abs(right - best.right) <= 1 && box.y < best.top)) best = { id: card.id, right, top: box.y }
  }
  return best?.id ?? null
})

/** The preview and the line of a drag in progress. */
const dragging = ref<{ title: string; x: number; y: number; preview: Box | null; line: Box | null } | null>(null)
const resizing = ref(false)
let endGesture: (() => void) | null = null
const DRAG_START = 5

/** Follow the pointer until it is let go (or Escape): the same way the dock's gestures do. */
function follow(handlers: { move: (e: PointerEvent) => void; up?: (e: PointerEvent) => void }) {
  endGesture?.()
  const move = (e: PointerEvent) => (e.buttons === 0 ? cancel() : handlers.move(e))
  const up = (e: PointerEvent) => {
    end()
    handlers.up?.(e)
  }
  const cancel = () => end()
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    cancel()
  }
  function end() {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', cancel)
    window.removeEventListener('keydown', key, true)
    window.removeEventListener('blur', cancel)
    document.body.style.cursor = ''
    document.documentElement.classList.remove('tk-gesture')
    dragging.value = null
    resizing.value = false
    endGesture = null
  }
  endGesture = end
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', cancel)
  window.addEventListener('keydown', key, true)
  window.addEventListener('blur', cancel)
  document.documentElement.classList.add('tk-gesture')
}

// --- Dividers -------------------------------------------------------------------

function pressSash(e: PointerEvent, sash: Sash) {
  if (e.button !== 0 || !editor.groups) return
  e.preventDefault()
  const from = { x: e.clientX, y: e.clientY }
  const grab = resizer(editor.groups, size.value.width, size.value.height, sash.row, sash.index)
  follow({
    move(e) {
      grab(sash.direction === 'row' ? e.clientX - from.x : e.clientY - from.y)
      // The tree changed in place: tell what draws it.
      editor.resized()
    },
  })
  resizing.value = true
  document.body.style.cursor = sash.direction === 'row' ? 'col-resize' : 'row-resize'
}

function keySash(e: KeyboardEvent, sash: Sash) {
  const [back, forward] = sash.direction === 'row' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
  if (e.key !== back && e.key !== forward || !editor.groups) return
  e.preventDefault()
  resizer(editor.groups, size.value.width, size.value.height, sash.row, sash.index)((e.key === forward ? 1 : -1) * (e.shiftKey ? 80 : 16))
  editor.resized()
}

// --- Dragging a tab ---------------------------------------------------------------

/** Where a drop at the pointer would go, and the line that says where among tabs. */
function targetAt(e: PointerEvent): { target: DropTarget; line: Box | null } | null {
  const under = document.elementFromPoint(e.clientX, e.clientY)
  const el = area.value
  if (!under || !el || !el.contains(under)) return null
  const bounds = el.getBoundingClientRect()
  const x = e.clientX - bounds.left
  const y = e.clientY - bounds.top
  // Over a side's tab bar: among its tabs.
  const bar = under.closest<HTMLElement>('.tabs[data-group]')
  if (bar && !under.closest('button')) {
    const tabs = [...bar.querySelectorAll<HTMLElement>('.tab')].map((t) => t.getBoundingClientRect())
    if (tabs.length) {
      const found = tabs.findIndex((t) => e.clientX < t.left + t.width / 2)
      const index = found < 0 ? tabs.length : found
      const box = tabs[Math.min(index, tabs.length - 1)]!
      const at = tabs[index] ? tabs[index]!.left : tabs.at(-1)!.right
      return { target: { to: 'tab', card: bar.dataset.group!, index }, line: { x: at - bounds.left - 1, y: box.top - bounds.top, width: 2, height: box.height } }
    }
  }
  const boxes = sides.value.flatMap(({ card, box }) => (box ? [{ id: card.id, box }] : []))
  const target = dropAt(x, y, bounds.width, bounds.height, boxes)
  return target ? { target, line: null } : null
}

function pressTab(e: PointerEvent, id: string) {
  const title = editor.tabOfId(id)?.name ?? ''
  const source: DragSource = { panel: id }
  const from = { x: e.clientX, y: e.clientY }
  let started = false
  follow({
    move(e) {
      if (!started && Math.hypot(e.clientX - from.x, e.clientY - from.y) < DRAG_START) return
      started = true
      e.preventDefault()
      document.body.style.cursor = 'grabbing'
      const found = targetAt(e)
      let preview: Box | null = null
      let line: Box | null = null
      if (found && editor.groups) {
        const box = previewDrop(editor.groups, source, found.target, size.value.width, size.value.height)
        if (box && found.line) line = found.line
        else preview = box
      }
      dragging.value = { title, x: e.clientX, y: e.clientY, preview, line }
    },
    up(e) {
      if (!started) return
      // The click that follows letting go is not a press of the tab.
      const stop = (ev: MouseEvent) => {
        ev.stopPropagation()
        ev.preventDefault()
      }
      window.addEventListener('click', stop, { capture: true, once: true })
      setTimeout(() => window.removeEventListener('click', stop, { capture: true }))
      const found = targetAt(e)
      if (found) editor.dropTab(source, found.target)
    },
  })
}

/** Work in a side as soon as it is pressed or focused. */
const focus = (id: string) => {
  if (editor.activeGroup !== id) editor.focusGroup(id)
}
</script>

<template>
  <div ref="area" class="split" :class="{ resizing, many: split }" data-testid="editor-sides">
    <section
      v-for="{ card, box } in sides"
      v-show="box"
      :key="card.id"
      class="side"
      :class="{ active: editor.activeGroup === card.id, dim: split && prefs.dimSide.get() && editor.activeGroup !== card.id }"
      :data-side="card.id"
      :style="box ? place(box) : undefined"
      @pointerdown.capture="focus(card.id)"
      @focusin="focus(card.id)"
    >
      <EditorTabs :group-id="card.id" :show-hide="card.id === cornerSide" @hide="editor.panelOpen = false" @press="pressTab" />
      <p v-if="editor.lastError && card.id === cornerSide" class="error" role="alert">{{ editor.lastError }}</p>
      <!-- The text view stays mounted behind a preview, with its undo history and place. -->
      <EditorPane :group-id="card.id" v-show="editor.activeGroup !== card.id || (!markdownPreview().showing && !view.showing)" class="body" />
      <template v-if="editor.activeGroup === card.id">
        <PluginFileView v-if="view.showing && view.viewer && editor.active" :key="`${view.viewer.id}\n${editor.active.path}`" :viewer="view.viewer" :tab="editor.active" class="body" />
        <MarkdownPreview v-else-if="markdownPreview().showing" class="body" />
      </template>
    </section>
    <div
      v-for="s in layout.sashes"
      :key="`${s.row}:${s.index}`"
      class="tk-sash"
      :class="s.direction"
      :style="place(s.box)"
      role="separator"
      tabindex="0"
      :aria-orientation="s.direction === 'row' ? 'vertical' : 'horizontal'"
      data-testid="editor-divider"
      @pointerdown="pressSash($event, s)"
      @keydown="keySash($event, s)"
    />
    <div v-if="dragging?.preview" class="tk-drop-preview" :style="place(dragging.preview)" data-testid="editor-drop-preview" />
    <div v-if="dragging?.line" class="tk-drop-line" :style="place(dragging.line)" />
    <Teleport to="body">
      <div v-if="dragging" class="tk-drag-label" data-tk-floating="all" :style="{ left: `${dragging.x + 14}px`, top: `${dragging.y + 12}px` }">{{ dragging.title }}</div>
    </Teleport>
  </div>
</template>

<style scoped>
.split { position: relative; flex: 1; min-height: 0; overflow: hidden; }
.side { position: absolute; display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; background: var(--tk-bg); }
.body { flex: 1; min-height: 0; }
/* The side you are not in is dimmed, so it is clear where typing goes. */
.side.dim .body { opacity: 0.55; transition: opacity calc(0.12s * var(--tk-motion)); }
.error { margin: 0; padding: 6px 12px; color: var(--tk-danger); background: var(--tk-danger-bg); font-size: calc(13px * var(--tk-text-scale)); }
/* The gap between sides is a line, so the divider can be a thicker target over it. */
.split.many .side + .side { border-left: 0; }
.tk-sash { background: var(--tk-border); }
.tk-sash.row::before { inset: 0 -3px; }
.tk-sash.column::before { inset: -3px 0; }
</style>
