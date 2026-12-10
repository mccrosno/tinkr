<script setup lang="ts">
// Marking up one picture, in the viewer's place: drawing tools, numbered pins and areas
// with notes, cropping, and sending the result to the message box, the clipboard or a file.
// The marks are `markup/model.ts` (in the picture's own pixels), drawn by `markup/draw.ts`;
// zooming is `app/pictureZoom.ts`. Every change is kept in `stores/markup.ts`, so the
// editor can go at any moment (closed, or replaced by another picture) without loss.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { canPan, clampView, fitView, isFit, panBy, wheelFactor, zoomAt, type View } from '../app/pictureZoom'
import { COLORS, drawMarks, drawSelection, inkOn, renderMarked, renderMask } from '../markup/draw'
import { maskName, markupName } from '../markup/files'
import {
  amend, clampPoint, commit, cropRect, fontSize, handles, hasAreas, isEmpty, isNumbered, lineWidth, move, nextId,
  numbered, redo, removeShape, replaceShape, resize, shapeAt, startHistory, tooSmall, undo, WIDTHS,
  type Doc, type History, type Point, type Rect, type Shape, type Size, type WidthName,
} from '../markup/model'
import { addToMessage, copyPng, savePng } from '../markup/output'
import { dragShape, startShape, toolForKey, TOOLS, type AreaForm, type ToolId } from '../markup/tools'
import { useChat } from '../stores/chat'
import { useKeybindings } from '../stores/keybindings'
import { useMarkup } from '../stores/markup'
import { useNotifications } from '../stores/notifications'
import type { ViewerPicture } from '../stores/viewer'
import { UI_ICONS } from '../builtins/icons'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ picture: ViewerPicture }>()
const emit = defineEmits<{ done: []; added: [] }>()

const chat = useChat()
const markup = useMarkup()
const keys = useKeybindings()

// A marked-up copy opens as its original with the marks on it.
const saved = markup.find(props.picture.src)
const source = saved?.src ?? props.picture.src
const name = saved?.name ?? props.picture.name

const history = shallowRef<History>(saved?.history ?? startHistory())
/** The doc as a drag has it so far; null outside a drag. */
const preview = shallowRef<Doc | null>(null)
const doc = computed(() => preview.value ?? history.value.doc)

const tool = ref<ToolId>('pen')
const areaForm = ref<AreaForm>('box')
const color = ref<string>(COLORS[0])
const widthName = ref<WidthName>('medium')
const selectedId = ref<number | null>(null)
const selected = computed(() => doc.value.shapes.find((s) => s.id === selectedId.value) ?? null)
const notes = computed(() => numbered(doc.value))

const root = ref<HTMLElement>()
const stage = ref<HTMLElement>()
const canvas = ref<HTMLCanvasElement>()
const entryBox = ref<HTMLTextAreaElement>()

const image = shallowRef<HTMLImageElement | null>(null)
const size = shallowRef<Size | null>(null)
const failed = ref('')

/** The note being typed, so that the whole of it is one step to undo. */
let noteEditing: number | null = null

function setHistory(next: History) {
  if (next === history.value) return
  history.value = next
  // Nothing was ever drawn: not worth one of the store's few places.
  if (!markup.find(source) && isEmpty(next.doc) && !next.past.length) return
  markup.keep({ src: source, name, history: next, notes: markup.find(source)?.notes ?? '' })
}

function change(next: Doc) {
  noteEditing = null
  setHistory(commit(history.value, next))
}

// The view

/** Room left around the whole picture, so handles at its edges can be grabbed. */
const MARGIN = 10
const view = shallowRef<View>({ scale: 1, x: 0, y: 0 })
const stageSize = shallowRef<Size>({ width: 0, height: 0 })
let fitted = true
const area = (): Size => ({ width: Math.max(1, stageSize.value.width - MARGIN * 2), height: Math.max(1, stageSize.value.height - MARGIN * 2) })

function show(next: View) {
  if (!size.value) return
  view.value = next
  fitted = isFit(next, size.value, area())
}
const fit = () => size.value && show(fitView(size.value, area()))
function zoomBy(factor: number, px = area().width / 2, py = area().height / 2) {
  if (size.value) show(zoomAt(view.value, view.value.scale * factor, px, py, size.value, area()))
}

function measure() {
  if (!stage.value) return
  stageSize.value = { width: stage.value.clientWidth, height: stage.value.clientHeight }
  if (size.value) view.value = fitted ? fitView(size.value, area()) : clampView(view.value, size.value, area())
  schedule()
}

/** Where a pointer event is, in the zoomed area's pixels. */
function inArea(e: MouseEvent): Point {
  const box = canvas.value!.getBoundingClientRect()
  return { x: e.clientX - box.left - MARGIN, y: e.clientY - box.top - MARGIN }
}
const toPicture = (at: Point): Point => ({ x: (at.x - view.value.x) / view.value.scale, y: (at.y - view.value.y) / view.value.scale })
const onPicture = (p: Point) => !!size.value && p.x >= 0 && p.y >= 0 && p.x <= size.value.width && p.y <= size.value.height

// Drawing, at most once a frame

let frame = 0
function schedule() {
  frame ||= requestAnimationFrame(draw)
}

/** The rectangle being dragged out with the crop tool. */
const cropping = shallowRef<Rect | null>(null)

function draw() {
  frame = 0
  const c = canvas.value
  const picture = size.value
  if (!c || !picture || !image.value) return
  const dpr = window.devicePixelRatio || 1
  const width = Math.max(1, Math.round(stageSize.value.width * dpr))
  const height = Math.max(1, Math.round(stageSize.value.height * dpr))
  if (c.width !== width) c.width = width
  if (c.height !== height) c.height = height
  const ctx = c.getContext('2d')
  if (!ctx) return
  const { scale, x, y } = view.value
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, width, height)
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * (x + MARGIN), dpr * (y + MARGIN))
  // Past 3x the picture's own pixels, show them as squares rather than blurred.
  ctx.imageSmoothingEnabled = scale < 3
  ctx.drawImage(image.value, 0, 0, picture.width, picture.height)
  const shown = doc.value
  const editing = entry.value?.id
  drawMarks(ctx, editing === undefined ? shown : removeShape(shown, editing))

  const crop = cropping.value ?? shown.crop
  if (crop) {
    // What will be cut off is dimmed, not hidden.
    ctx.beginPath()
    ctx.rect(0, 0, picture.width, picture.height)
    ctx.rect(crop.x, crop.y, crop.width, crop.height)
    ctx.fillStyle = 'rgba(0, 0, 0, 0.6)'
    ctx.fill('evenodd')
    ctx.lineWidth = 1 / scale
    ctx.strokeStyle = '#ffffff'
    ctx.strokeRect(crop.x, crop.y, crop.width, crop.height)
  }
  if (selected.value && editing === undefined) drawSelection(ctx, selected.value, handles(selected.value), 1 / scale)
}

// Text being typed onto the picture

const entry = shallowRef<{ at: Point; color: string; width: number; id?: number } | null>(null)
const entryText = ref('')

function openEntry(next: NonNullable<typeof entry.value>, text = '') {
  entry.value = next
  entryText.value = text
  void nextTick(() => entryBox.value?.focus())
}

function commitEntry() {
  const at = entry.value
  if (!at) return
  entry.value = null
  const text = entryText.value.replace(/\s+$/, '')
  const now = history.value.doc
  const before = now.shapes.find((s) => s.id === at.id)
  if (before?.kind === 'text') {
    if (!text) change(removeShape(now, before.id))
    else if (text !== before.text) change(replaceShape(now, { ...before, text }))
  } else if (text) {
    change({ ...now, shapes: [...now.shapes, { id: nextId(now), kind: 'text', at: at.at, text, color: at.color, width: at.width }] })
  }
  schedule()
}

function cancelEntry() {
  entry.value = null
  root.value?.focus()
  schedule()
}

const entryStyle = computed(() => {
  const at = entry.value
  if (!at) return {}
  const { scale, x, y } = view.value
  // Kept inside the stage, whatever the zoom.
  const left = Math.max(0, Math.min(MARGIN + x + at.at.x * scale, stageSize.value.width - 80))
  const top = Math.max(0, Math.min(MARGIN + y + at.at.y * scale, stageSize.value.height - 40))
  return {
    left: `${left}px`,
    top: `${top}px`,
    maxWidth: `${stageSize.value.width - left}px`,
    maxHeight: `${stageSize.value.height - top}px`,
    fontSize: `${Math.max(12, fontSize(at.width) * scale)}px`,
    // The mark's own colors, as it will be drawn.
    color: at.color,
    backgroundColor: inkOn(at.color),
  }
})
const entryRows = computed(() => entryText.value.split('\n').length)
const entryCols = computed(() => Math.max(8, ...entryText.value.split('\n').map((l) => l.length + 2)))

// Pointer

type Drag = { pointer: number } & (
  | { kind: 'pan'; from: Point; start: View }
  | { kind: 'move'; from: Point; shape: Shape }
  | { kind: 'resize'; handle: number; shape: Shape }
  | { kind: 'draw'; shape: Shape }
  | { kind: 'crop'; from: Point }
  | { kind: 'text'; at: Point }
)
const drag = shallowRef<Drag | null>(null)
const spaceHeld = ref(false)

function onDown(e: PointerEvent) {
  const typing = entry.value !== null
  // Takes the keyboard from a note or the text box, which commits it.
  root.value?.focus()
  commitEntry()
  if (drag.value || !size.value) return
  const at = inArea(e)
  const pointer = e.pointerId
  if (e.button === 1 || (e.button === 0 && spaceHeld.value)) {
    drag.value = { pointer, kind: 'pan', from: at, start: view.value }
  } else if (e.button === 0) {
    // The click that ends some typing doesn't also start the next.
    if (typing) return
    drag.value = press(pointer, at)
  }
  if (drag.value) canvas.value!.setPointerCapture(pointer)
  schedule()
}

/** What a press with the current tool starts. */
function press(pointer: number, at: Point): Drag | null {
  const picture = size.value!
  const now = history.value.doc
  const p = toPicture(at)
  /** Screen pixels in picture units. */
  const px = 1 / view.value.scale
  if (tool.value === 'select') {
    const current = selected.value
    const handle = current ? handles(current).findIndex((h) => Math.hypot(h.x - p.x, h.y - p.y) <= 9 * px) : -1
    if (current && handle >= 0) return { pointer, kind: 'resize', handle, shape: current }
    const hit = shapeAt(now.shapes, p, 6 * px)
    selectedId.value = hit?.id ?? null
    if (hit) return { pointer, kind: 'move', from: p, shape: hit }
    return canPan(view.value, picture, area()) ? { pointer, kind: 'pan', from: at, start: view.value } : null
  }
  if (tool.value === 'crop') return { pointer, kind: 'crop', from: p }
  // A pin or text starts on the picture; a drawing may start beside it and is held to it.
  if ((tool.value === 'pin' || tool.value === 'text') && !onPicture(p)) return null
  if (tool.value === 'text') return { pointer, kind: 'text', at: p }
  const style = { id: nextId(now), color: color.value, width: lineWidth(widthName.value, picture) }
  const shape = startShape(tool.value, clampPoint(p, picture), style, areaForm.value)
  if (!shape) return null
  preview.value = { ...now, shapes: [...now.shapes, shape] }
  return { pointer, kind: 'draw', shape }
}

function onMove(e: PointerEvent) {
  const d = drag.value
  const picture = size.value
  if (!d || e.pointerId !== d.pointer || !picture) return
  const at = inArea(e)
  const p = toPicture(at)
  const now = history.value.doc
  if (d.kind === 'pan') {
    show(panBy(d.start, at.x - d.from.x, at.y - d.from.y, picture, area()))
  } else if (d.kind === 'move') {
    const dx = p.x - d.from.x
    const dy = p.y - d.from.y
    // A click that selects shouldn't nudge.
    if (preview.value || Math.hypot(dx, dy) * view.value.scale >= 3) preview.value = replaceShape(now, move(d.shape, dx, dy))
  } else if (d.kind === 'resize') {
    // Always from the shape as it was, so the corner opposite stays put when they cross.
    preview.value = replaceShape(now, resize(d.shape, d.handle, clampPoint(p, picture)))
  } else if (d.kind === 'draw') {
    // A fast pen stroke has more points than there are events; not every webview gives them.
    const coalesced = 'points' in d.shape ? (e.getCoalescedEvents?.() ?? []) : []
    let shape = d.shape
    for (const each of coalesced.length ? coalesced : [e]) shape = dragShape(shape, clampPoint(toPicture(inArea(each)), picture), 1.5 / view.value.scale)
    drag.value = { ...d, shape }
    preview.value = { ...now, shapes: [...now.shapes, shape] }
  } else if (d.kind === 'crop') {
    cropping.value = cropRect(d.from, p, picture)
  }
  schedule()
}

function onUp(e: PointerEvent) {
  const d = drag.value
  if (!d || e.pointerId !== d.pointer) return
  const result = preview.value
  const crop = cropping.value
  endDrag()
  if (d.kind === 'draw') {
    // A stray click with a drawing tool leaves nothing behind.
    if (!result || tooSmall(d.shape, 4 / view.value.scale)) return
    change(result)
    if (isNumbered(d.shape)) focusNote(d.shape.id)
  } else if (d.kind === 'text') {
    openEntry({ at: d.at, color: color.value, width: lineWidth(widthName.value, size.value!) })
  } else if (d.kind === 'crop') {
    if (crop) change({ ...history.value.doc, crop })
  } else if (result) {
    change(result)
  }
}

/** Stop a drag, keeping nothing of it. Also how it ends, before the result is committed. */
function endDrag() {
  const d = drag.value
  drag.value = null
  preview.value = null
  cropping.value = null
  if (d && canvas.value?.hasPointerCapture(d.pointer)) canvas.value.releasePointerCapture(d.pointer)
  schedule()
}

/** The system took the pointer away (`pointercancel`, or the capture was lost). */
function onLost(e: PointerEvent) {
  if (drag.value?.pointer === e.pointerId) endDrag()
}

function onWheel(e: WheelEvent) {
  e.preventDefault()
  const at = inArea(e)
  zoomBy(wheelFactor(e.deltaY, e.deltaMode, area().height), at.x, at.y)
}

function onDoubleClick(e: MouseEvent) {
  if (tool.value !== 'select') return
  const hit = shapeAt(history.value.doc.shapes, toPicture(inArea(e)), 6 / view.value.scale)
  if (hit?.kind === 'text') openEntry({ at: hit.at, color: hit.color, width: hit.width, id: hit.id }, hit.text)
  else if (hit && isNumbered(hit)) focusNote(hit.id)
}

// Tools and the marks

function pickTool(id: ToolId) {
  commitEntry()
  tool.value = id
  selectedId.value = null
}

function pickColor(next: string) {
  color.value = next
  const s = selected.value
  if (s && s.color !== next) change(replaceShape(history.value.doc, { ...s, color: next }))
}

function pickWidth(next: WidthName) {
  widthName.value = next
  const s = selected.value
  if (!s || !size.value) return
  const width = lineWidth(next, size.value)
  if (s.width !== width) change(replaceShape(history.value.doc, { ...s, width }))
}

const shownColor = computed(() => selected.value?.color ?? color.value)
const shownWidth = computed<WidthName | null>(() => {
  const s = selected.value
  if (!s || !size.value) return widthName.value
  return (Object.keys(WIDTHS) as WidthName[]).find((w) => Math.abs(lineWidth(w, size.value!) - s.width) < 0.01) ?? null
})

function remove(id: number) {
  if (selectedId.value === id) selectedId.value = null
  change(removeShape(history.value.doc, id))
}

function stepBack() {
  if (drag.value) return
  commitEntry()
  noteEditing = null
  setHistory(undo(history.value))
}

function stepForward() {
  if (drag.value) return
  commitEntry()
  noteEditing = null
  setHistory(redo(history.value))
}

const resetCrop = () => change({ ...history.value.doc, crop: null })

function setNote(id: number, e: Event) {
  const shape = history.value.doc.shapes.find((s) => s.id === id)
  if (!shape || !isNumbered(shape)) return
  const next = replaceShape(history.value.doc, { ...shape, note: (e.target as HTMLInputElement).value })
  setHistory(noteEditing === id ? amend(history.value, next) : commit(history.value, next))
  noteEditing = id
}

function focusNote(id: number) {
  void nextTick(() => root.value?.querySelector<HTMLInputElement>(`input[data-note="${id}"]`)?.focus())
}

// Getting the picture out

const busy = ref(false)
const status = ref('')
let statusTimer: ReturnType<typeof setTimeout> | undefined
function say(text: string) {
  status.value = text
  clearTimeout(statusTimer)
  statusTimer = setTimeout(() => (status.value = ''), 4000)
}
const warn = (text: string) => void useNotifications().show({ level: 'warn', text })
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e))

const canAttach = computed(() => chat.features.attachments)
const replacing = computed(() => props.picture.replace !== undefined && chat.draftAttachments.some((a) => a.id === props.picture.replace))

const render = () => renderMarked(image.value!, size.value!, history.value.doc)

async function add() {
  if (busy.value || !size.value || !canAttach.value) return
  commitEntry()
  busy.value = true
  try {
    const marked = history.value
    const png = await render()
    if (await addToMessage({ png, source, name, history: marked, replace: props.picture.replace })) emit('added')
    else warn(chat.attachError || "The picture couldn't be attached.")
  } catch (e) {
    warn(reason(e))
  } finally {
    busy.value = false
  }
}

/** Not async: the clipboard must be asked for while the click is still being handled. */
function copy() {
  if (!size.value) return
  commitEntry()
  copyPng(render()).then(
    () => say('Copied'),
    () => warn("The clipboard wouldn't take the picture."),
  )
}

async function save(what: 'picture' | 'mask') {
  if (busy.value || !size.value) return
  commitEntry()
  if (what === 'mask' && !hasAreas(history.value.doc)) return
  busy.value = true
  try {
    const png = what === 'mask' ? renderMask(size.value, history.value.doc) : render()
    const path = await savePng(png, what === 'mask' ? maskName(name) : markupName(name))
    if (path) say(`Saved ${path}`)
  } catch (e) {
    warn(`Couldn't save: ${reason(e)}`)
  } finally {
    busy.value = false
    // The system's dialog may have left the keyboard nowhere.
    if (document.activeElement === document.body) root.value?.focus()
  }
}

function leave() {
  commitEntry()
  emit('done')
}

// Keyboard

/**
 * Listens on the window ahead of everything (capture), so keys still arrive when the focus
 * fell to the page, and Tinkr's shortcuts (Ctrl+W...) don't act on what's behind. Keys
 * aimed elsewhere (a dialog, the command palette) are left alone.
 */
function onKeydown(e: KeyboardEvent) {
  const el = root.value
  const target = e.target
  if (!el || !(target instanceof Node)) return
  if (!el.contains(target) && target !== document.body && target !== document.documentElement) return
  if (e.isComposing) return
  const take = () => {
    e.preventDefault()
    e.stopPropagation()
  }
  const typing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
  const key = e.key.toLowerCase()
  const mod = e.ctrlKey || e.metaKey

  if (e.key === 'Escape') {
    take()
    if (entry.value) cancelEntry()
    else if (typing) el.focus()
    else if (drag.value) endDrag()
    else if (selectedId.value !== null) selectedId.value = null
    else leave()
    return
  }
  if (typing) {
    // Enter finishes the text or note (Shift+Enter is a new line); the rest is the field's.
    if (e.key === 'Enter' && !e.shiftKey) {
      take()
      el.focus()
    } else if (keys.commandForKey(e)) take()
    return
  }

  if (mod && !e.altKey) {
    if (key === 'z') e.shiftKey ? stepForward() : stepBack()
    else if (key === 'y') stepForward()
    else if (key === 'c') copy()
    else if (key === 's') void save('picture')
    else {
      if (keys.commandForKey(e)) take()
      return
    }
    take()
    return
  }
  if (keys.commandForKey(e)) return take()
  if (e.altKey) return

  if (e.key === ' ') {
    // A button reached with Tab keeps Space; otherwise it's held to move the picture.
    if (target instanceof HTMLButtonElement && target.matches(':focus-visible')) return
    spaceHeld.value = true
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    if (selected.value && !drag.value) remove(selected.value.id)
  } else if (e.key === '+' || e.key === '=') zoomBy(1.25)
  else if (e.key === '-' || e.key === '_') zoomBy(1 / 1.25)
  else if (e.key === '0') fit()
  else {
    const next = toolForKey(e.key)
    if (!next || drag.value) return
    pickTool(next)
  }
  take()
}

function onKeyup(e: KeyboardEvent) {
  if (e.key === ' ') spaceHeld.value = false
}
const onBlur = () => (spaceHeld.value = false)

/** A click on a button leaves the keyboard with the editor (and finishes any typing). */
function onMouseDown(e: MouseEvent) {
  if (!(e.target as Element).closest('button')) return
  e.preventDefault()
  root.value?.focus()
}

const cursor = computed(() => {
  if (drag.value?.kind === 'pan') return 'grabbing'
  if (spaceHeld.value) return 'grab'
  if (tool.value === 'select') return drag.value?.kind === 'move' ? 'move' : 'default'
  return tool.value === 'text' ? 'text' : 'crosshair'
})

// Setup

watch([doc, view, selectedId, entry, cropping, image], schedule)

let resized: ResizeObserver | undefined
onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
  window.addEventListener('keyup', onKeyup, true)
  window.addEventListener('blur', onBlur)
  resized = new ResizeObserver(measure)
  resized.observe(stage.value!)
  root.value!.focus()
  const img = new Image()
  img.onload = () => {
    if (!img.naturalWidth || !img.naturalHeight) {
      failed.value = "This picture has no size of its own, so it can't be marked up."
      return
    }
    size.value = { width: img.naturalWidth, height: img.naturalHeight }
    image.value = img
    measure()
    fit()
  }
  img.onerror = () => (failed.value = "The picture couldn't be loaded.")
  img.src = source
})

onBeforeUnmount(() => {
  commitEntry()
  window.removeEventListener('keydown', onKeydown, true)
  window.removeEventListener('keyup', onKeyup, true)
  window.removeEventListener('blur', onBlur)
  resized?.disconnect()
  cancelAnimationFrame(frame)
  clearTimeout(statusTimer)
})
</script>

<template>
  <div ref="root" class="markup" data-tk-part="markup" tabindex="-1" data-testid="markup" @mousedown="onMouseDown">
    <div class="controls">
      <div class="bar">
        <span class="title" :title="name">{{ name }}</span>
        <span class="status" role="status">{{ status }}</span>
        <span class="spacer" />
        <span v-if="!canAttach" class="hint">This chat's agent doesn't take attachments.</span>
        <button v-else type="button" class="tk-button primary" :disabled="busy || !size" data-testid="markup-add" @click="add">
          {{ replacing ? 'Update attachment' : 'Add to message' }}
        </button>
        <button type="button" class="tk-button" :disabled="!size" title="Copy the picture (Ctrl+C)" data-testid="markup-copy" @click="copy">Copy</button>
        <button type="button" class="tk-button" :disabled="busy || !size" title="Save as a PNG (Ctrl+S)" data-testid="markup-save" @click="save('picture')">Save as…</button>
        <button
          v-if="hasAreas(doc)"
          type="button"
          class="tk-button"
          :disabled="busy || !size"
          title="Save the selected areas as a mask: white where selected"
          data-testid="markup-mask"
          @click="save('mask')"
        >
          Save mask…
        </button>
        <button type="button" class="tk-button" title="Back to the picture (Escape)" data-testid="markup-done" @click="leave">Done</button>
      </div>

      <div class="bar" role="toolbar" aria-label="Markup tools">
        <span class="group">
          <button
            v-for="t in TOOLS"
            :key="t.id"
            type="button"
            class="tk-icon-button"
            :aria-pressed="tool === t.id"
            :aria-label="t.label"
            :title="`${t.label} (${t.key.toUpperCase()})`"
            :data-testid="`markup-tool-${t.id}`"
            @click="pickTool(t.id)"
          >
            <AppIcon :icon="{ path: t.icon }" :size="17" />
          </button>
        </span>
        <span v-if="tool === 'area'" class="group">
          <button type="button" class="tk-chip" :aria-pressed="areaForm === 'box'" data-testid="markup-area-box" @click="areaForm = 'box'">Box</button>
          <button type="button" class="tk-chip" :aria-pressed="areaForm === 'lasso'" data-testid="markup-area-lasso" @click="areaForm = 'lasso'">Lasso</button>
        </span>
        <span class="group" role="group" aria-label="Color">
          <button
            v-for="c in COLORS"
            :key="c"
            type="button"
            class="swatch"
            :style="{ backgroundColor: c }"
            :aria-pressed="shownColor === c"
            :aria-label="`Color ${c}`"
            :title="`Color ${c}`"
            @click="pickColor(c)"
          />
        </span>
        <span class="group" role="group" aria-label="Width">
          <button
            v-for="(_, w) in WIDTHS"
            :key="w"
            type="button"
            class="tk-icon-button"
            :aria-pressed="shownWidth === w"
            :aria-label="`${w} lines`"
            :title="`${w} lines`"
            @click="pickWidth(w)"
          >
            <span class="dot" :class="w" />
          </button>
        </span>
        <span class="group">
          <button type="button" class="tk-icon-button" :disabled="!history.past.length" aria-label="Undo" title="Undo (Ctrl+Z)" data-testid="markup-undo" @click="stepBack">
            <AppIcon :icon="{ path: UI_ICONS.rewind }" :size="17" />
          </button>
          <button type="button" class="tk-icon-button" :disabled="!history.future.length" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" data-testid="markup-redo" @click="stepForward">
            <span class="mirrored"><AppIcon :icon="{ path: UI_ICONS.rewind }" :size="17" /></span>
          </button>
          <button v-if="selected" type="button" class="tk-icon-button" aria-label="Delete the selected mark" title="Delete (Del)" data-testid="markup-delete" @click="remove(selected.id)">
            <AppIcon :icon="{ path: UI_ICONS.trash }" :size="17" />
          </button>
          <button v-if="doc.crop" type="button" class="tk-chip" data-testid="markup-reset-crop" @click="resetCrop">Reset crop</button>
        </span>
        <span class="group">
          <button type="button" class="tk-icon-button" :disabled="!size" aria-label="Zoom out" title="Zoom out (-)" @click="zoomBy(1 / 1.25)">−</button>
          <button type="button" class="tk-chip amount" :disabled="!size" title="Show the whole picture (0)" data-testid="markup-fit" @click="fit()">
            {{ Math.round(view.scale * 100) }}%
          </button>
          <button type="button" class="tk-icon-button" :disabled="!size" aria-label="Zoom in" title="Zoom in (+)" @click="zoomBy(1.25)">+</button>
        </span>
      </div>
    </div>

    <div class="body">
      <div ref="stage" class="stage">
        <p v-if="failed" class="failed" role="alert">{{ failed }}</p>
        <canvas
          ref="canvas"
          :style="{ cursor }"
          :aria-label="`${name}, with marks`"
          data-testid="markup-canvas"
          @pointerdown.prevent="onDown"
          @pointermove="onMove"
          @pointerup="onUp"
          @pointercancel="onLost"
          @lostpointercapture="onLost"
          @mousedown.prevent
          @auxclick.prevent
          @dblclick.prevent="onDoubleClick"
          @wheel="onWheel"
          @contextmenu.prevent
        />
        <textarea
          v-if="entry"
          ref="entryBox"
          v-model="entryText"
          class="entry"
          :style="entryStyle"
          :rows="entryRows"
          :cols="entryCols"
          wrap="off"
          spellcheck="false"
          aria-label="Text on the picture (Enter to finish, Shift+Enter for a new line)"
          data-testid="markup-text"
          @blur="commitEntry"
        />
      </div>

      <ol v-if="notes.length" class="notes" aria-label="Notes" data-testid="markup-notes">
        <li v-for="(s, i) in notes" :key="s.id" :class="{ selected: s.id === selectedId }">
          <span class="number" :style="{ backgroundColor: s.color, color: inkOn(s.color) }">{{ i + 1 }}</span>
          <input
            class="tk-input"
            :value="s.note"
            :data-note="s.id"
            :placeholder="s.kind === 'pin' ? 'Note for this pin' : 'Note for this area'"
            :aria-label="`Note ${i + 1}`"
            @input="setNote(s.id, $event)"
            @blur="noteEditing = null"
          />
          <button type="button" class="tk-icon-button" :aria-label="`Delete mark ${i + 1}`" :title="`Delete mark ${i + 1}`" @click="remove(s.id)">
            <AppIcon :icon="{ path: UI_ICONS.close }" :size="14" />
          </button>
        </li>
      </ol>
    </div>
  </div>
</template>

<style scoped>
.markup { container-type: size; display: flex; flex: 1; flex-direction: column; width: 100%; min-width: 0; min-height: 0; outline: none; }
/* In a small window the controls scroll rather than squeeze the picture away. */
.controls { flex: none; max-height: 45%; overflow-y: auto; padding: 6px 10px; }
.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; font-size: calc(13px * var(--tk-text-scale)); }
.bar + .bar { margin-top: 6px; column-gap: 14px; }
.title { min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.status, .hint { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.spacer { flex: 1; }
.group { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; min-width: 0; }
/* Room for the ring around the chosen color, which the scrolling box would otherwise clip. */
.bar + .bar { padding: 3px 0; }
.swatch { flex: none; width: 18px; height: 18px; margin: 0 3px; padding: 0; border: 1px solid var(--tk-border); border-radius: 50%; }
.swatch[aria-pressed='true'] { box-shadow: 0 0 0 2px var(--tk-bg), 0 0 0 4px var(--tk-accent); }
.dot { display: block; border-radius: 50%; background: currentColor; }
.dot.thin { width: 4px; height: 4px; }
.dot.medium { width: 8px; height: 8px; }
.dot.thick { width: 13px; height: 13px; }
.mirrored { display: inline-flex; transform: scaleX(-1); }
.amount { min-width: 52px; justify-content: center; font-variant-numeric: tabular-nums; }
.body { display: flex; flex: 1; min-width: 0; min-height: 0; }
.stage { position: relative; flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
/* Out of the flow, so the canvas's own pixel size never changes the stage's. */
canvas { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; user-select: none; -webkit-user-select: none; }
.entry { position: absolute; z-index: 1; margin: 0; padding: 0 2px; border: 1px dashed var(--tk-accent); border-radius: min(3px, var(--tk-radius-sm)); outline: none; resize: none; overflow: auto; font-family: var(--tk-font); font-weight: 700; line-height: 1.25; white-space: pre; }
.failed { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; margin: 0; padding: 12px; text-align: center; color: var(--tk-text-muted); }
.notes { flex: none; width: min(260px, 38%); min-height: 0; margin: 0; padding: 4px 10px 10px 4px; overflow-y: auto; list-style: none; }
.notes li { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 2px; border-radius: var(--tk-radius-sm); }
.notes li.selected { background: var(--tk-surface-2); }
.notes input { flex: 1; min-width: 0; width: 0; }
.number { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 50%; font-size: calc(11px * var(--tk-text-scale)); font-weight: 700; }
/* A narrow window: the notes go under the picture. */
@container (max-width: 560px) {
  .body { flex-direction: column; }
  .notes { width: auto; max-height: 35%; padding: 4px 10px 8px; }
}
</style>
