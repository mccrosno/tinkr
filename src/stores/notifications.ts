// Every alert on screen: toasts (small messages, bottom right unless told otherwise) and
// dialogs (over a backdrop, one at a time). Used by Tinkr itself and, through
// plugins/alerts.ts and plugins/notifications.ts, by plugins. A toast's time can be held
// while someone is using it. `components/Alerts.vue` draws them.

import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

/** The nine places an alert can be. */
export const POSITIONS = ['top-start', 'top', 'top-end', 'center-start', 'center', 'center-end', 'bottom-start', 'bottom', 'bottom-end'] as const
export type Position = (typeof POSITIONS)[number]

export type AlertLevel = 'info' | 'success' | 'warn' | 'error' | 'question' | 'none'

export interface ToastAction {
  label: string
  run: () => void
  /** Leave the alert up after the button is clicked. */
  keepOpen?: boolean
  /** Which button it is, for its looks. Left out: the first one stands out. */
  kind?: 'confirm' | 'deny' | 'cancel'
  className?: string
}

export interface AlertInput {
  type: 'text' | 'textarea' | 'select' | 'checkbox'
  label?: string
  placeholder?: string
  options?: { value: string; label: string }[]
  /** What's in the field now. */
  value: string | boolean
  /** Why it was refused, shown under the field. */
  error?: string
}

/** Why an alert went. */
export type CloseReason = 'button' | 'click' | 'backdrop' | 'close' | 'escape' | 'timer' | 'replaced' | 'program'

export interface Alert {
  id: number
  /** False for a dialog. */
  toast: boolean
  level: AlertLevel
  title?: string
  text: string
  /** Who said it (a plugin's display name). */
  source?: string
  /** Optional buttons, e.g. "Ask Claude to fix". */
  actions?: ToastAction[]
  input?: AlertInput
  /** Draws content of its own into the alert; may return a cleanup. */
  mount?: (el: HTMLElement) => void | (() => void)
  /** Whether a click on it (for a dialog, outside it) closes it. Left out: see `closesOnClick`. */
  dismissOnClick?: boolean
  /** Dialogs only; default true. */
  dismissOnEscape?: boolean
  /** Milliseconds until it goes by itself; 0 = it stays. Left out = by level. */
  duration?: number
  /** Default true. */
  timerBar?: boolean
  position?: Position
  /** CSS lengths. */
  width?: string
  height?: string
  className?: string
  /** Called once, however it goes. */
  onClose?: (reason: CloseReason) => void
  /** Set by the store, for the bar: how long this run of the timer is (0 = none). */
  ms?: number
  /** Set by the store: grows each time the timer starts again. */
  run?: number
  /** Set by the store: the timer is on hold. */
  paused?: boolean
}

/** Why a timer can be on hold; it runs when there's no reason left. */
export type Hold = 'hover' | 'typing' | 'card' | 'queued'

/**
 * Does a click close it? Not when it asks for something: an input, content of its own, or
 * buttons. A dialog's lone "OK" only acknowledges it, so that one still can.
 */
export function closesOnClick(a: Alert) {
  if (a.dismissOnClick !== undefined) return a.dismissOnClick
  if (a.input || a.mount) return false
  const buttons = a.actions ?? []
  return a.toast ? !buttons.length : buttons.every((b) => b.kind === 'confirm') && buttons.length < 2
}

const INFO_MS = 5000
/** Toasts up at once. */
const MOST = 5
let nextId = 1

interface Timer {
  /** Milliseconds left when it was last started or paused. */
  left: number
  since: number
  /** Absent while paused. */
  handle?: ReturnType<typeof setTimeout>
}

export const useNotifications = defineStore('notifications', () => {
  const alerts = ref<Alert[]>([])
  const toasts = computed(() => alerts.value.filter((a) => a.toast))
  /** The one dialog showing; the rest wait their turn. */
  const dialog = computed(() => alerts.value.find((a) => !a.toast) ?? null)
  const timers = new Map<number, Timer>()
  const holds = new Map<number, Set<Hold>>()
  const find = (id: number) => alerts.value.find((a) => a.id === id)

  function stopTimer(id: number) {
    clearTimeout(timers.get(id)?.handle)
    timers.delete(id)
  }

  function wait(id: number, timer: Timer) {
    timer.since = Date.now()
    timer.handle = setTimeout(() => dismiss(id, 'timer'), timer.left)
  }

  function startTimer(alert: Alert) {
    stopTimer(alert.id)
    // Left out: dialogs and errors stay, other toasts go after a few seconds.
    alert.ms = alert.duration ?? (!alert.toast || alert.level === 'error' ? 0 : INFO_MS)
    alert.run = (alert.run ?? 0) + 1
    if (alert.ms <= 0) return
    const timer: Timer = { left: alert.ms, since: 0 }
    timers.set(alert.id, timer)
    if (!alert.paused) wait(alert.id, timer)
  }

  /** Add or remove one reason to hold an alert's time. */
  function hold(id: number, why: Hold, on: boolean) {
    const alert = find(id)
    if (!alert) return
    const reasons = holds.get(id) ?? new Set<Hold>()
    holds.set(id, reasons)
    if (on) reasons.add(why)
    else reasons.delete(why)
    const paused = reasons.size > 0
    if (!!alert.paused === paused) return
    alert.paused = paused
    const timer = timers.get(id)
    if (!timer) return
    if (!paused) return wait(id, timer)
    clearTimeout(timer.handle)
    timer.handle = undefined
    timer.left = Math.max(0, timer.left - (Date.now() - timer.since))
  }

  /** A dialog behind another one doesn't use up its time. */
  const queue = () => alerts.value.filter((a) => !a.toast).forEach((a, i) => hold(a.id, 'queued', i > 0))

  function show(a: Omit<Alert, 'id' | 'toast'> & { toast?: boolean }) {
    const id = nextId++
    alerts.value.push({ ...a, id, toast: a.toast ?? true })
    // The one in the list is the reactive one: changing it is what redraws.
    startTimer(find(id)!)
    queue()
    if (toasts.value.length > MOST) dismiss(toasts.value[0]!.id, 'replaced')
    return id
  }

  /** Change one that's up (its time starts again). False if it has gone. */
  function update(id: number, changes: Partial<Omit<Alert, 'id' | 'toast' | 'onClose'>>) {
    const alert = find(id)
    if (!alert) return false
    Object.assign(alert, changes)
    startTimer(alert)
    return true
  }

  function dismiss(id: number, reason: CloseReason = 'program') {
    const alert = find(id)
    if (!alert) return
    stopTimer(id)
    holds.delete(id)
    alerts.value = alerts.value.filter((a) => a.id !== id)
    queue()
    alert.onClose?.(reason)
  }

  return { alerts, toasts, dialog, show, update, hold, dismiss }
})
