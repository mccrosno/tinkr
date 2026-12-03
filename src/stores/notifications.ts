// Toasts: short messages in the corner (a plugin failed to load, something was saved).
// Unless a duration says otherwise, errors stay until dismissed and the rest disappear
// after a few seconds.

import { defineStore } from 'pinia'
import { ref } from 'vue'

export interface ToastAction {
  label: string
  run: () => void
  /** Leave the toast up after the button is clicked. */
  keepOpen?: boolean
}

export interface Toast {
  id: number
  level: 'info' | 'warn' | 'error'
  text: string
  /** Who said it (a plugin's display name). */
  source?: string
  /** Optional buttons, e.g. "Ask Claude to fix". */
  actions?: ToastAction[]
  /** Milliseconds until it goes by itself; 0 = it stays. Left out = by level. */
  duration?: number
  /** Called once, however it goes. */
  onClose?: () => void
}

const INFO_MS = 5000
const MOST = 5
let nextId = 1

export const useNotifications = defineStore('notifications', () => {
  const toasts = ref<Toast[]>([])
  const timers = new Map<number, ReturnType<typeof setTimeout>>()

  function startTimer(toast: Toast) {
    clearTimeout(timers.get(toast.id))
    const ms = toast.duration ?? (toast.level === 'error' ? 0 : INFO_MS)
    if (ms > 0) timers.set(toast.id, setTimeout(() => dismiss(toast.id), ms))
  }

  function show(t: Omit<Toast, 'id'>) {
    const toast = { id: nextId++, ...t }
    toasts.value.push(toast)
    startTimer(toast)
    if (toasts.value.length > MOST) dismiss(toasts.value[0]!.id)
    return toast.id
  }

  /** Change a toast that's up (its time starts again). False if it has gone. */
  function update(id: number, changes: Partial<Omit<Toast, 'id' | 'onClose'>>) {
    const toast = toasts.value.find((t) => t.id === id)
    if (!toast) return false
    Object.assign(toast, changes)
    startTimer(toast)
    return true
  }

  function dismiss(id: number) {
    const toast = toasts.value.find((t) => t.id === id)
    if (!toast) return
    clearTimeout(timers.get(id))
    timers.delete(id)
    toasts.value = toasts.value.filter((t) => t.id !== id)
    toast.onClose?.()
  }

  return { toasts, show, update, dismiss }
})
