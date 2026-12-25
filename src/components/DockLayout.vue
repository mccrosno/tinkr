<script setup lang="ts">
// The docking area. The arrangement lives in `Dock` (layout/dock.ts); this component
// draws what it says: each card at its box, with its tabs, menu and panels, and a "sash"
// in every gap to drag. It also turns pointer movements into the dock's operations:
// dragging a tab (or a card by its header) elsewhere, and resizing. Over the cards it
// draws the floating panels, which it moves and sizes too. Styles are in styles/dock.css.
// Panels come from the plugin registry; presets and floats from the layout store.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Dock, type CardView, type DockView } from '../layout/dock'
import { overPinTarget, pinBefore, pinDropBefore, startPanelDrag } from '../layout/drag'
import { floatBox, movedBox, resizedBox, type Edges } from '../layout/floats'
import { navBox, navHeight } from '../layout/nav'
import { fluidResize } from '../layout/fluid'
import { dropAt, GROUP_INSETS, junctions, nearestJunction, type Box, type Junction, type Sash } from '../layout/geometry'
import { paintPanels } from '../layout/panelColors'
import type { DragSource, DropTarget } from '../layout/tree'
import { askAboutNewPlugins, pluginsReady } from '../plugins/boot'
import { useAppearance } from '../stores/appearance'
import { useLayout, type ActiveFloat } from '../stores/layout'
import { usePlugins } from '../stores/plugins'
import { useRail } from '../stores/rail'
import AppIcon from './AppIcon.vue'
import EmptyDock from './EmptyDock.vue'
import FloatingPanel from './FloatingPanel.vue'
import GroupHeader from './GroupHeader.vue'
import PanelHost from './PanelHost.vue'
import PanelMenu from './PanelMenu.vue'
import PanelTab from './PanelTab.vue'

const layout = useLayout()
const plugins = usePlugins()
const appearance = useAppearance()
const rail = useRail()

const root = ref<HTMLElement>()
const view = shallowRef<DockView>({ cards: [], groups: [], sashes: [] })

const dock = new Dock(
  (id) => {
    const p = plugins.panels.get(id)
    return p && { location: p.location }
  },
  () => appearance.gap,
  () => (appearance.nav === 'stacked' && !rail.collapsed ? navHeight.value : 0),
  () => appearance.groupStyle,
)
function draw() {
  view.value = dock.view()
  navBox.value = view.value.head ?? null
}
dock.onChange(draw)
watch([() => appearance.gap, () => appearance.nav, () => rail.collapsed, navHeight, () => appearance.groupStyle], draw)

// Cards are drawn in the order they were made, however they're arranged: moving an
// element in the page would reset the scrolling inside it.
const cards = computed(() => [...view.value.cards].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })))

const place = (box: Box) => ({ left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px` })
const titleOf = (panel: string) => plugins.panels.get(panel)?.title ?? panel

let observer: ResizeObserver | null = null
function measure() {
  const el = root.value
  if (!el) return
  area.value = { width: el.clientWidth, height: el.clientHeight }
  dock.setArea(el.clientWidth, el.clientHeight)
  draw()
}

// --- Floating panels ----------------------------------------------------------

const area = shallowRef({ width: 0, height: 0 })
/** Where the chat's conversation is: what a chat's own floats stay inside. Null while it isn't on screen. */
const conversation = shallowRef<Box | null>(null)
let watched: Element | null = null
let conversationObserver: ResizeObserver | null = null

function measureConversation() {
  const el = root.value
  if (!el) return
  const card = view.value.cards.find((c) => c.front === 'chat' && !c.hidden && !c.covered)
  const chatCard = card && el.querySelector(`.tk-card[data-card="${card.id}"]`)
  // The messages, so a float never covers the message box; the whole card if the chat is drawn differently.
  const target = chatCard && (chatCard.querySelector('[data-tk-part~="chat.messages"]') ?? chatCard.querySelector('.tk-card-body'))
  if (target !== watched) {
    if (watched) conversationObserver?.unobserve(watched)
    if (target) conversationObserver?.observe(target)
    watched = target ?? null
  }
  const bounds = el.getBoundingClientRect()
  const r = target?.getBoundingClientRect()
  const next = r && r.width > 0 && r.height > 0 ? { x: r.left - bounds.left, y: r.top - bounds.top, width: r.width, height: r.height } : null
  const was = conversation.value
  if (next?.x !== was?.x || next?.y !== was?.y || next?.width !== was?.width || next?.height !== was?.height) conversation.value = next
  layout.setAreas(area.value, next)
}
watch([view, area], measureConversation, { flush: 'post' })

/** The float being dragged or sized, and where it is for now (in its own area). */
const lifted = shallowRef<{ panel: string; box: Box } | null>(null)

const areaOf = (f: ActiveFloat): Box => (f.scope === 'window' ? { x: 0, y: 0, ...area.value } : (conversation.value ?? { x: 0, y: 0, width: 0, height: 0 }))

/** Drawn in the order of their ids, however they overlap: moving an element would reset its scrolling. */
const floating = computed(() => {
  const front = [...layout.floats].sort((a, b) => a.z - b.z).map((f) => f.panel)
  return [...layout.floats]
    .sort((a, b) => a.panel.localeCompare(b.panel))
    .map((f) => {
      const inside = areaOf(f)
      const box = lifted.value?.panel === f.panel ? lifted.value.box : floatBox(f, inside)
      return {
        float: f,
        box: { ...box, x: box.x + inside.x, y: box.y + inside.y },
        shown: !f.hidden && inside.width > 0 && (f.scope === 'window' || !!conversation.value),
        // Above the sashes (2, 3) and the empty dock (5), in the order they were last used.
        z: 11 + front.indexOf(f.panel),
      }
    })
})

onMounted(async () => {
  observer = new ResizeObserver(measure)
  observer.observe(root.value!)
  conversationObserver = new ResizeObserver(measureConversation)
  measure()
  // Dev only: the e2e scripts inspect the layout.
  if (import.meta.env.DEV) Object.assign(window, { __tinkrDock: dock })
  startPanelDrag.value = (e, panel, title) => startDrag(e, { panel }, title, { fromRail: true })
  // Lay out the saved arrangement once the panels it mentions are registered.
  await pluginsReady()
  layout.attach(dock)
  await askAboutNewPlugins()
})
onBeforeUnmount(() => {
  observer?.disconnect()
  conversationObserver?.disconnect()
  endGesture?.()
  startPanelDrag.value = null
})

// --- Right-click menu ---------------------------------------------------------

/** Each card's menu, to open it from the header. */
const menus = new Map<string, InstanceType<typeof PanelMenu>>()
function keepMenu(card: string, menu: unknown) {
  if (menu) menus.set(card, menu as InstanceType<typeof PanelMenu>)
  else menus.delete(card)
}

/** On a tab it's that panel's menu; elsewhere on the header, the front panel's. */
function openMenu(e: MouseEvent, card: CardView) {
  const tab = (e.target as Element).closest<HTMLElement>('.tk-tab')
  menus.get(card.id)?.open(tab?.dataset.tkPanel ?? card.front, e.clientX, e.clientY)
}

// --- Panel colors -----------------------------------------------------------

/** Panels with their own amount of see-through keep their colors as they move (layout/panelColors.ts). */
function paint() {
  const onScreen = [...(root.value?.querySelectorAll<HTMLElement>('.tk-card, .tk-float') ?? [])]
  paintPanels(
    appearance.panelColors,
    plugins.panels.values(),
    onScreen.map((el) => ({ front: el.dataset.tkPanel, el })),
  )
}
// `sync`: colors are on before anything that copies them (the terminal) hears of a change.
watch([() => appearance.panelColors, () => [...plugins.panels.keys()].join()], paint, { immediate: true, flush: 'sync' })
watch([view, floating], paint, { flush: 'post' })

/** A header too narrow for every tab's name shows the icons of the ones behind (PanelTab.vue). */
function fitTabs() {
  for (const row of root.value?.querySelectorAll<HTMLElement>('.tk-tabs') ?? []) {
    // Measured with every name showing, before anything is painted.
    row.removeAttribute('data-tk-compact')
    if (row.scrollWidth > row.clientWidth) row.setAttribute('data-tk-compact', '')
  }
}

/** A card with more tabs than fit, even as icons, scrolls its header to the one in front. */
watch(
  view,
  () => {
    fitTabs()
    for (const tab of root.value?.querySelectorAll<HTMLElement>('.tk-tab[data-tk-state=active]') ?? []) {
      const row = tab.parentElement!
      const from = tab.offsetLeft - row.offsetLeft
      if (from < row.scrollLeft) row.scrollLeft = from
      else if (from + tab.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = from + tab.offsetWidth - row.clientWidth
    }
  },
  { flush: 'post' },
)
function scrollTabs(e: WheelEvent) {
  ;(e.currentTarget as HTMLElement).scrollLeft += e.deltaY
}

// --- Pointer gestures ---------------------------------------------------------

/** Ends the drag or resize under way. */
let endGesture: (() => void) | null = null

/** Follow the pointer until the button is let go, Escape is pressed or the window loses focus. */
function follow(handlers: { move: (e: PointerEvent) => void; up?: (e: PointerEvent) => void; cancel?: () => void }) {
  endGesture?.()
  const move = (e: PointerEvent) => {
    // The button was let go somewhere we didn't hear about it.
    if (e.buttons === 0) cancel()
    else handlers.move(e)
  }
  const up = (e: PointerEvent) => {
    end()
    handlers.up?.(e)
  }
  const cancel = () => {
    end()
    handlers.cancel?.()
  }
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
    resizing.value = []
    overPinTarget.value = false
    pinDropBefore.value = undefined
    lifted.value = null
    endGesture = null
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', cancel)
  window.addEventListener('keydown', key, true)
  window.addEventListener('blur', cancel)
  // While it lasts, frames in panels don't swallow the pointer (dock.css).
  document.documentElement.classList.add('tk-gesture')
  endGesture = cancel
}

// --- Dragging tabs and cards ----------------------------------------------------

/** The pointer has to move this far (px) before a press becomes a drag. */
const DRAG_START = 5

interface Drag {
  title: string
  x: number
  y: number
  /** Where it would end up. */
  preview: Box | null
  /** Where among a card's tabs it would go. */
  line: Box | null
}
const dragging = ref<Drag | null>(null)

/** What a drop at the pointer would do: pin the panel (before another pin, or last), or move it; null for nothing. */
function targetAt(e: PointerEvent, source: DragSource, options: { fromRail?: boolean } = {}): { pin: string; before: string | null } | { target: DropTarget; line: Box | null } | null {
  const under = document.elementFromPoint(e.clientX, e.clientY)
  const rail = under?.closest('[data-pin-target]')
  if ('panel' in source && rail) {
    const pins = [...rail.querySelectorAll<HTMLElement>('[data-pin]')].map((p) => {
      const box = p.getBoundingClientRect()
      return { id: p.dataset.pin!, top: box.top, height: box.height }
    })
    return { pin: source.panel, before: pinBefore(e.clientY, pins) }
  }
  // A floating panel stays floating: from the rail it can only be reordered.
  if (options.fromRail && 'panel' in source && layout.floatOf(source.panel)) return null
  const el = root.value!
  if (!under || !el.contains(under)) return null
  const bounds = el.getBoundingClientRect()
  const x = e.clientX - bounds.left
  const y = e.clientY - bounds.top
  // Over a card's header: among its tabs. (The very top of the dock is still its edge.)
  const header = under.closest<HTMLElement>('.tk-card-header')
  if (header && y > 4) {
    const tabs = [...header.querySelectorAll<HTMLElement>('.tk-tab')].map((t) => t.getBoundingClientRect())
    const found = tabs.findIndex((t) => e.clientX < t.left + t.width / 2)
    const index = found < 0 ? tabs.length : found
    const next = tabs[index]
    const at = next ? next.left : tabs.at(-1)!.right
    const box = tabs[Math.min(index, tabs.length - 1)]
    return {
      target: { to: 'tab', card: header.parentElement!.dataset.card!, index },
      line: { x: at - bounds.left - 1, y: box.top - bounds.top, width: 2, height: box.height },
    }
  }
  const onScreen = view.value.cards.filter((c) => !c.hidden && !c.covered)
  const found = dropAt(x, y, bounds.width, bounds.height, onScreen, view.value.groups, GROUP_INSETS[appearance.groupStyle])
  // Alt turns putting something beside a card into grouping it with that card (a group isn't grouped).
  const target = found?.to === 'beside' && e.altKey && !('group' in source) && onScreen.some((c) => c.id === found.card) ? ({ ...found, to: 'group' } as DropTarget) : found
  return target && { target, line: null }
}

/** `fromRail`: started on a rail icon, which a click still presses until the pointer moves. */
function startDrag(e: PointerEvent, source: DragSource, title: string, options: { fromRail?: boolean } = {}) {
  const from = { x: e.clientX, y: e.clientY }
  let started = false
  follow({
    move(e) {
      if (!started && Math.hypot(e.clientX - from.x, e.clientY - from.y) < DRAG_START) return
      started = true
      e.preventDefault()
      document.body.style.cursor = 'grabbing'
      const found = targetAt(e, source, options)
      overPinTarget.value = !!found && 'pin' in found
      pinDropBefore.value = found && 'pin' in found ? found.before : undefined
      let preview: Box | null = null
      let line: Box | null = null
      if (found && 'target' in found) {
        const box = dock.preview(source, found.target)
        // Among tabs, a line says where; elsewhere the box it would fill.
        if (box && found.line) line = found.line
        else preview = box
      }
      dragging.value = { title, x: e.clientX, y: e.clientY, preview, line }
    },
    up(e) {
      if (!started) return
      // The click that follows letting go on a rail icon isn't a press of it.
      if (options.fromRail) swallowClick()
      const found = targetAt(e, source, options)
      if (found && 'pin' in found) rail.pinBefore(found.pin, found.before)
      else if (found) dock.drop(source, found.target)
    },
  })
}

/** Ignore the next click, if it comes at once (it does, when the pointer was let go on a button). */
function swallowClick() {
  const stop = (e: MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
  }
  window.addEventListener('click', stop, { capture: true, once: true })
  setTimeout(() => window.removeEventListener('click', stop, { capture: true }))
}

/**
 * A press that may become a drag. Preventing the default stops text being selected, and
 * also stops focus moving, so take it away by hand (a rename box saves when it loses it).
 */
function hold(e: PointerEvent) {
  e.preventDefault()
  ;(document.activeElement as HTMLElement | null)?.blur()
}

function pressTab(e: PointerEvent, panel: string) {
  if (e.button !== 0) return
  hold(e)
  layout.show(panel)
  startDrag(e, { panel }, titleOf(panel))
}

/** A group's title strip drags the whole group. */
function pressGroup(e: PointerEvent, group: { id: string; name: string }) {
  if (e.button !== 0) return
  hold(e)
  startDrag(e, { group: group.id }, group.name)
}

/** The header's empty room drags the whole card. */
function pressHeader(e: PointerEvent, card: CardView) {
  if (e.button !== 0 || (e.target as Element).closest('.tk-tab, button')) return
  hold(e)
  startDrag(e, { card: card.id }, card.tabs.map(titleOf).join(', '))
}

// --- Dragging and sizing floating panels ------------------------------------------

function dragFloat(e: PointerEvent, f: ActiveFloat, change: (dx: number, dy: number) => Box, cursor: string) {
  const from = { x: e.clientX, y: e.clientY }
  let box: Box | null = null
  follow({
    move(e) {
      if (!box && Math.hypot(e.clientX - from.x, e.clientY - from.y) < DRAG_START) return
      box = change(e.clientX - from.x, e.clientY - from.y)
      document.body.style.cursor = cursor
      lifted.value = { panel: f.panel, box }
    },
    up() {
      if (box) layout.placeFloat(f.panel, box)
    },
  })
}

function moveFloat(e: PointerEvent, f: ActiveFloat) {
  hold(e)
  const inside = areaOf(f)
  const start = floatBox(f, inside)
  dragFloat(e, f, (dx, dy) => movedBox(start, dx, dy, inside), 'grabbing')
}

function sizeFloat(e: PointerEvent, f: ActiveFloat, edges: Edges) {
  if (e.button !== 0) return
  hold(e)
  const inside = areaOf(f)
  const start = floatBox(f, inside)
  const cursor = getComputedStyle(e.target as Element).cursor
  dragFloat(e, f, (dx, dy) => resizedBox(start, edges, dx, dy, inside), cursor)
}

// --- Resizing ---------------------------------------------------------------------

/** How far (px) an arrow key moves a sash; with Shift, the larger. */
const KEY_STEP = 10
const KEY_STEP_LARGE = 50
/** The sashes being dragged: one, or two when the pointer is moving both axes. */
const resizing = ref<string[]>([])
const sashKey = (s: Sash) => `${s.row}:${s.index}`

/** Where the sashes meet, for dragging both at once. */
const meetings = computed(() => junctions(view.value.sashes))
const meetingKey = (j: Junction) => `${sashKey(j.sideways)}|${sashKey(j.vertical)}`
const CORNER_SIZE = 14

/**
 * A press on a sash, or on the meeting of two (`corner`). It moves along the sash's own
 * axis; where the sash meets another, moving the pointer off its line also moves that
 * one, so the drag can turn from up and down to sideways, or go diagonally (layout/fluid.ts).
 */
function pressSash(e: PointerEvent, sash: Sash, corner?: Junction) {
  if (e.button !== 0) return
  e.preventDefault()
  const bounds = root.value!.getBoundingClientRect()
  const join = corner ?? nearestJunction(meetings.value, sash, e.clientX - bounds.left, e.clientY - bounds.top)
  // Pressed on the meeting: the sideways sash leads. Otherwise the pressed one does.
  const own = corner ? corner.sideways : sash
  const meets = join && (join.sideways === own ? join.vertical : join.sideways)
  const axis = (s: Sash) => (s.direction === 'row' ? 'x' : 'y')
  const grab = (s: Sash) => dock.resizer(s.row, s.index)
  const move = fluidResize({
    own: axis(own),
    from: { x: e.clientX, y: e.clientY },
    ownResize: grab(own),
    other: meets ? () => grab(meets) : null,
    corner: !!corner,
    onBoth: () => {
      resizing.value = [sashKey(own), sashKey(meets!)]
      document.body.style.cursor = 'move'
    },
  })
  follow({ move: (e) => move(e.clientX, e.clientY) })
  resizing.value = [sashKey(own)]
  document.body.style.cursor = own.direction === 'row' ? 'col-resize' : 'row-resize'
  // `follow` has started; a corner press already moves both.
  if (corner) {
    resizing.value = [sashKey(corner.sideways), sashKey(corner.vertical)]
    document.body.style.cursor = 'move'
  }
}

function keySash(e: KeyboardEvent, sash: Sash) {
  const [back, forward] = sash.direction === 'row' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
  if (e.key !== back && e.key !== forward) return
  e.preventDefault()
  const step = e.shiftKey ? KEY_STEP_LARGE : KEY_STEP
  dock.resizer(sash.row, sash.index)(e.key === forward ? step : -step)
}
</script>

<template>
  <div ref="root" class="tk-dock" data-tk-part="dock">
    <!-- Behind the cards, which are drawn inside them. -->
    <section v-for="g in view.groups" :key="g.id" class="tk-panel-group" data-tk-part="group" :data-group="g.id" :data-style="appearance.groupStyle" :style="place(g.box)">
      <GroupHeader :group="g" :compact="appearance.groupStyle === 'compact'" @press="pressGroup($event, g)" />
    </section>
    <section
      v-for="c in cards"
      v-show="!c.hidden && !c.covered"
      :key="c.id"
      class="tk-card"
      :data-card="c.id"
      data-tk-part="card"
      :data-tk-panel="c.front"
      :data-tk-group="c.group ?? undefined"
      :style="place(c.box)"
      @pointerdown.capture="dock.focus(c.id)"
      @focusin="dock.focus(c.id)"
    >
      <header class="tk-card-header" data-tk-part="card.header" @pointerdown="pressHeader($event, c)" @contextmenu.prevent="openMenu($event, c)">
        <div class="tk-tabs" role="tablist" @wheel.passive="scrollTabs">
          <PanelTab
            v-for="id in c.tabs"
            :key="id"
            :panel="id"
            :active="id === c.front"
            @pointerdown="pressTab($event, id)"
            @keydown.self.enter.prevent="layout.show(id)"
            @keydown.self.space.prevent="layout.show(id)"
          />
        </div>
        <div v-if="plugins.panels.get(c.front)?.buttons?.length" class="tk-panel-buttons">
          <button
            v-for="(b, i) in plugins.panels.get(c.front)!.buttons"
            :key="i"
            type="button"
            class="tk-icon-button"
            :title="b.title"
            :aria-label="b.title"
            @click="plugins.pressPanelButton(c.front, i)"
          >
            <AppIcon :icon="{ path: b.icon }" :size="16" />
          </button>
        </div>
        <PanelMenu :ref="(menu) => keepMenu(c.id, menu)" :card="c" />
      </header>
      <div class="tk-card-body">
        <PanelHost v-for="id in c.tabs" v-show="id === c.front" :key="id" :panel="id" />
      </div>
    </section>
    <div
      v-for="s in view.sashes"
      :key="sashKey(s)"
      class="tk-sash"
      :class="[s.direction, { active: resizing.includes(sashKey(s)) }]"
      :data-tk-floating="resizing.includes(sashKey(s)) ? 'all' : undefined"
      :style="place(s.box)"
      role="separator"
      tabindex="0"
      aria-label="Resize panels"
      :aria-orientation="s.direction === 'row' ? 'vertical' : 'horizontal'"
      @pointerdown="pressSash($event, s)"
      @keydown="keySash($event, s)"
    />
    <!-- Where two sashes meet, a bigger spot that drags both. -->
    <div
      v-for="j in meetings"
      :key="meetingKey(j)"
      class="tk-corner"
      :style="{ left: `${j.x - CORNER_SIZE / 2}px`, top: `${j.y - CORNER_SIZE / 2}px`, width: `${CORNER_SIZE}px`, height: `${CORNER_SIZE}px` }"
      :data-tk-floating="resizing.includes(sashKey(j.sideways)) ? 'all' : undefined"
      aria-hidden="true"
      @pointerdown="pressSash($event, j.sideways, j)"
    />
    <FloatingPanel
      v-for="f in floating"
      v-show="f.shown"
      :key="f.float.panel"
      :float="f.float"
      :dragging="lifted?.panel === f.float.panel"
      :style="{ ...place(f.box), zIndex: f.z }"
      @move="moveFloat($event, f.float)"
      @resize="(event, edges) => sizeFloat(event, f.float, edges)"
    />
    <div v-if="dragging?.preview" class="tk-drop-preview" :style="place(dragging.preview)" />
    <div v-if="dragging?.line" class="tk-drop-line" :style="place(dragging.line)" />
    <EmptyDock v-if="layout.empty" />
    <Teleport to="body">
      <!-- Beside the pointer, so it never hides what's under it. -->
      <div v-if="dragging" class="tk-drag-label" data-tk-floating="all" :style="{ left: `${dragging.x + 14}px`, top: `${dragging.y + 12}px` }">{{ dragging.title }}</div>
    </Teleport>
  </div>
</template>
