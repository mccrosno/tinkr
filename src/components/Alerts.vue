<script setup lang="ts">
// Where alerts go (stores/notifications.ts): toasts in one of nine places, and dialogs
// one at a time over a backdrop. While Claude's permission, plan or question card waits
// in the chat on screen, anything a plugin could put over it is held back.
import { computed, nextTick, ref, watch } from 'vue'
import { useChat } from '../stores/chat'
import { closesOnClick, POSITIONS, useNotifications, type Alert, type Position } from '../stores/notifications'
import AlertBox from './AlertBox.vue'

const notes = useNotifications()
const chat = useChat()

const at = (position: Position) => notes.toasts.filter((a) => (a.position ?? 'bottom-end') === position)

/**
 * A plugin's dialog, or a plugin's toast that was moved or resized, waits while a card
 * needs an answer. Tinkr's own (no `source`) and ordinary corner toasts carry on.
 */
const isHeld = (a: Alert) => !!a.source && chat.pendingPermissions > 0 && (!a.toast || !!(a.position || a.width || a.height))

watch(
  () => notes.alerts.map((a) => `${a.id}:${isHeld(a)}`).join(' '),
  () => notes.alerts.forEach((a) => notes.hold(a.id, 'card', isHeld(a))),
  { immediate: true },
)

const FIELDS = 'input, textarea, select, [contenteditable]'
/** Clicks on these are for them, not for closing the alert. */
const CONTROLS = `button, a, label, summary, audio, video, [role="button"], ${FIELDS}`

function click(alert: Alert, event: MouseEvent) {
  if (!closesOnClick(alert) || (event.target as Element).closest(CONTROLS)) return
  // Dragging over the text to select it ends in a click too.
  const selection = getSelection()
  if (selection && !selection.isCollapsed && (event.currentTarget as Element).contains(selection.anchorNode)) return
  notes.dismiss(alert.id, 'click')
}

// A toast's time is held while the pointer is on it or something is being typed into it.
const typing = (el: Element) => el.contains(document.activeElement) && !!document.activeElement?.matches(FIELDS)
const enter = (a: Alert) => notes.hold(a.id, 'hover', true)
const leave = (a: Alert) => notes.hold(a.id, 'hover', false)
const focus = (a: Alert, event: FocusEvent) => notes.hold(a.id, 'typing', typing(event.currentTarget as Element))
const blur = (a: Alert, event: FocusEvent) => {
  if (!(event.currentTarget as Element).contains(event.relatedTarget as Node | null)) notes.hold(a.id, 'typing', false)
}

// ---- The dialog --------------------------------------------------------------------

const box = ref<HTMLElement>()
let before: HTMLElement | null = null

watch(
  () => (notes.dialog && !isHeld(notes.dialog) ? notes.dialog.id : null),
  async (id, old) => {
    if (id === null) {
      if (old != null) before?.focus()
      before = null
      return
    }
    before ??= document.activeElement as HTMLElement | null
    await nextTick()
    // The field if there is one; otherwise the box itself, never a button: an Enter that
    // was meant for the message box mustn't answer the dialog.
    const dialog = box.value
    ;(dialog?.querySelector<HTMLElement>('.field input, .field textarea, .field select') ?? dialog)?.focus()
  },
  { immediate: true },
)

function keydown(alert: Alert, event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.stopPropagation()
    if (alert.dismissOnEscape !== false) notes.dismiss(alert.id, 'escape')
  } else if (event.key === 'Tab') {
    // Tab stays inside the dialog.
    const stops = [...box.value!.querySelectorAll<HTMLElement>(`button, [href], [tabindex="0"], ${FIELDS}`)]
    const first = stops[0]
    const last = stops[stops.length - 1]
    const now = document.activeElement
    if (event.shiftKey && (now === first || now === box.value)) {
      event.preventDefault()
      last?.focus()
    } else if (!event.shiftKey && now === last) {
      event.preventDefault()
      first?.focus()
    }
  }
}

// Only a press that starts and ends on the backdrop counts: not the end of a text selection.
const pressedBackdrop = ref(false)
function backdrop(alert: Alert) {
  if (pressedBackdrop.value && closesOnClick(alert)) notes.dismiss(alert.id, 'backdrop')
}

const size = (a: Alert) => ({ ...(a.width ? { width: a.width } : {}), ...(a.height ? { height: a.height } : {}) })

// ---- Leaving -----------------------------------------------------------------------

/** A toast on its way out leaves its column, so the others can slide into its place. */
function pin(el: Element) {
  const toast = el as HTMLElement
  const column = toast.offsetParent as HTMLElement | null
  if (!column) return
  toast.style.left = `${toast.offsetLeft}px`
  toast.style.width = `${toast.offsetWidth}px`
  // Pinned to the edge its column is held by.
  if (column.dataset.position?.startsWith('top')) toast.style.top = `${toast.offsetTop}px`
  else toast.style.bottom = `${column.clientHeight - toast.offsetTop - toast.offsetHeight}px`
}

const tidy = (el: Element) => el.querySelectorAll<HTMLElement & { tidy?: () => void }>('.custom').forEach((c) => c.tidy?.())

const shown = computed(() => notes.dialog)
</script>

<template>
  <Transition name="dialog" appear @after-leave="tidy">
    <div
      v-if="shown"
      v-show="!isHeld(shown)"
      :key="shown.id"
      :class="['backdrop', shown.position ?? 'center']"
      data-tk-part="alert.backdrop"
      data-tk-floating
      data-tk-skins="off"
      @pointerdown="pressedBackdrop = $event.target === $event.currentTarget"
      @click.self="backdrop(shown)"
    >
      <div
        ref="box"
        :class="['alert', 'dialog', shown.level, shown.className]"
        :style="size(shown)"
        role="dialog"
        aria-modal="true"
        :aria-label="shown.title || shown.source || 'Alert'"
        tabindex="-1"
        data-testid="dialog"
        data-tk-part="alert"
        :data-tk-state="shown.level"
        @keydown="keydown(shown, $event)"
      >
        <AlertBox :alert="shown" />
      </div>
    </div>
  </Transition>

  <TransitionGroup
    v-for="position in POSITIONS"
    :key="position"
    name="toast"
    tag="div"
    :class="['toasts', position]"
    :data-position="position"
    aria-live="polite"
    @before-leave="pin"
    @after-leave="tidy"
  >
    <div
      v-for="a in at(position)"
      v-show="!isHeld(a)"
      :key="a.id"
      :class="['alert', 'toast', a.level, a.className, { clickable: closesOnClick(a) }]"
      :style="size(a)"
      role="status"
      data-testid="toast"
      data-tk-part="toast"
      data-tk-floating
      :data-tk-state="a.level"
      @click="click(a, $event)"
      @pointerenter="enter(a)"
      @pointerleave="leave(a)"
      @focusin="focus(a, $event)"
      @focusout="blur(a, $event)"
    >
      <AlertBox :alert="a" />
    </div>
  </TransitionGroup>
</template>

<style scoped>
.alert {
  --level: var(--tk-accent);
  position: relative; box-sizing: border-box; display: flex; align-items: flex-start; gap: 10px; overflow: hidden;
  max-width: 100%; max-height: 100%;
  background: var(--tk-alert-bg); color: var(--tk-alert-text); border: 1px solid var(--tk-alert-border); border-radius: var(--tk-alert-radius); box-shadow: var(--tk-shadow);
  line-height: 1.45;
}
.alert.success { --level: var(--tk-ok); }
.alert.warn { --level: var(--tk-warn); }
.alert.error { --level: var(--tk-danger); }

/* Where a theme blurs its picture behind the panels (Dusk), alerts are frosted glass too:
   a solid slab looks stuck on there. "Reduce effects" removes the class, and with it this. */
.tk-glass .alert {
  background: linear-gradient(115deg, color-mix(in srgb, var(--level) 16%, transparent), transparent 55%), color-mix(in srgb, var(--tk-alert-bg) 62%, transparent);
  border-color: color-mix(in srgb, var(--tk-alert-text) 17%, transparent);
  box-shadow: var(--tk-shadow), inset 0 1px 0 color-mix(in srgb, var(--tk-alert-text) 9%, transparent);
  backdrop-filter: blur(var(--tk-blur)) saturate(1.5);
}

/* Below the title bar, so the window's buttons stay in reach. */
.backdrop { position: fixed; inset: 40px 0 0 0; z-index: 890; display: flex; align-items: center; justify-content: center; padding: 16px; background: var(--tk-alert-backdrop); }
.backdrop.top-start, .backdrop.top, .backdrop.top-end { align-items: flex-start; }
.backdrop.bottom-start, .backdrop.bottom, .backdrop.bottom-end { align-items: flex-end; }
.backdrop.top-start, .backdrop.center-start, .backdrop.bottom-start { justify-content: flex-start; }
.backdrop.top-end, .backdrop.center-end, .backdrop.bottom-end { justify-content: flex-end; }
.dialog { width: 420px; padding: 16px 14px 18px 16px; font-size: calc(14px * var(--tk-text-scale)); }
.dialog:focus { outline: none; }
.dialog :deep(.icon) { width: 30px; height: 30px; }

/* Each column spans the window and lets clicks through; only the toasts take them. */
.toasts { position: fixed; left: 12px; right: 12px; z-index: 900; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; pointer-events: none; }
.toasts.top-start, .toasts.top, .toasts.top-end { top: 48px; }
.toasts.center-start, .toasts.center, .toasts.center-end { top: 50%; transform: translateY(-50%); }
.toasts.bottom-start, .toasts.bottom, .toasts.bottom-end { bottom: 14px; }
.toasts.top-start, .toasts.center-start, .toasts.bottom-start { align-items: flex-start; }
.toasts.top, .toasts.center, .toasts.bottom { align-items: center; }
.toast { width: 360px; max-height: 40vh; flex: none; padding: 11px 10px 13px 12px; font-size: calc(13px * var(--tk-text-scale)); pointer-events: auto; }
.toast.clickable { cursor: pointer; }
.toast.clickable:hover { border-color: color-mix(in srgb, var(--level) 55%, var(--tk-alert-border)); }

/* Toasts slide in from their side (from above or below in the middle column) and fade. */
.toast-enter-active, .toast-leave-active { transition: transform calc(0.22s * var(--tk-motion)) ease, opacity calc(0.22s * var(--tk-motion)) ease; }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translateX(calc(100% + 16px)); }
.top-start .toast-enter-from, .center-start .toast-enter-from, .bottom-start .toast-enter-from,
.top-start .toast-leave-to, .center-start .toast-leave-to, .bottom-start .toast-leave-to { transform: translateX(calc(-100% - 16px)); }
.top .toast-enter-from, .top .toast-leave-to { transform: translateY(-24px); }
.center .toast-enter-from, .center .toast-leave-to, .bottom .toast-enter-from, .bottom .toast-leave-to { transform: translateY(24px); }
.toast-leave-active { position: absolute; pointer-events: none; }
.toast-move { transition: transform calc(0.22s * var(--tk-motion)) ease; }

.dialog-enter-active, .dialog-leave-active { transition: opacity calc(0.18s * var(--tk-motion)) ease; }
.dialog-enter-active .dialog, .dialog-leave-active .dialog { transition: transform calc(0.18s * var(--tk-motion)) ease; }
.dialog-enter-from, .dialog-leave-to { opacity: 0; }
.dialog-enter-from .dialog, .dialog-leave-to .dialog { transform: translateY(8px) scale(0.96); }
.dialog-leave-active { pointer-events: none; }

/* Less motion: fade without sliding. The bar still runs down: it says how long is left. */
@media (prefers-reduced-motion: reduce) {
  .toasts .toast-enter-from, .toasts .toast-leave-to { transform: none; }
  .toast-move { transition: none; }
  .dialog-enter-from .dialog, .dialog-leave-to .dialog { transform: none; }
}
</style>
