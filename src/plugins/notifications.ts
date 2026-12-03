// `api.notifications`: a plugin's toasts. Always under the plugin's name, and anything
// that would outlive the plugin badly (buttons that run its code, a toast that was
// told to stay) goes when it unloads.

import { useNotifications, type Alert, type ToastAction } from '../stores/notifications'
import type { NotificationHandle, NotificationOptions, NotificationsApi, SoundsApi } from './api'

export const MAX_ACTIONS = 3
const MAX_LABEL = 40
const MIN_MS = 1000
const MAX_MS = 10 * 60 * 1000

type Level = 'info' | 'warn' | 'error'

export interface PluginNotificationOptions {
  /** The plugin's display name. */
  source: string
  sounds: Pick<SoundsApi, 'play'>
  disposed(): boolean
  log(level: Level, message: string): void
  /** Wraps a plugin's callback so its errors are logged under it. */
  guard(what: string, fn: () => unknown): () => void
}

export function createNotifications(plugin: PluginNotificationOptions): { api: NotificationsApi; close(): void } {
  /** Toasts to take down on unload. */
  const bound = new Set<number>()

  function duration(ms: unknown) {
    if (ms === undefined) return undefined
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) throw new Error('"duration" is a number of milliseconds, or 0 to stay until dismissed')
    return ms === 0 ? 0 : Math.min(MAX_MS, Math.max(MIN_MS, ms))
  }

  function actions(list: NotificationOptions['actions']): ToastAction[] | undefined {
    if (list === undefined) return undefined
    if (!Array.isArray(list) || list.length > MAX_ACTIONS) throw new Error(`"actions" is a list of at most ${MAX_ACTIONS} buttons`)
    return list.map((action) => {
      const { label, run, keepOpen } = action ?? {}
      if (typeof label !== 'string' || !label.trim() || typeof run !== 'function') throw new Error('each action needs a "label" and a "run" function')
      return { label: label.slice(0, MAX_LABEL), run: plugin.guard(`the "${label}" button`, run), ...(keepOpen ? { keepOpen: true } : {}) }
    })
  }

  /** What was asked for, checked. Only what was given is set. */
  function read(options: NotificationOptions) {
    // After unload nothing may call into the plugin or stay up, so only the words are kept.
    if (plugin.disposed()) return { changes: {} as Partial<Alert>, sound: undefined }
    const changes: Partial<Alert> = {}
    if (options.duration !== undefined) changes.duration = duration(options.duration)
    if (options.actions !== undefined) changes.actions = actions(options.actions)
    return { changes, sound: options.sound }
  }

  const bind = (id: number, { actions, duration }: Partial<Alert>) => {
    if (actions?.length || duration === 0) bound.add(id)
  }

  function show(level: Level, message: string, options: NotificationOptions = {}): NotificationHandle {
    const { changes, sound } = read(options)
    // Before the toast, so a mistake in the sound is thrown without leaving one up.
    if (sound !== undefined) plugin.sounds.play(sound)
    const notes = useNotifications()
    const text = String(message)
    const id: number = notes.show({ level, text, source: plugin.source, ...changes, onClose: () => void bound.delete(id) })
    bind(id, changes)
    plugin.log(level, text)

    return {
      get active() {
        return notes.toasts.some((t) => t.id === id)
      },
      update(next, given = {}) {
        if (!notes.toasts.some((t) => t.id === id)) return false
        const { changes, sound } = read(given)
        if (sound !== undefined) plugin.sounds.play(sound)
        const newLevel = plugin.disposed() ? undefined : given.level
        notes.update(id, { ...changes, text: String(next), ...(newLevel ? { level: newLevel } : {}) })
        bind(id, changes)
        return true
      },
      dismiss: () => notes.dismiss(id),
      dispose: () => notes.dismiss(id),
    }
  }

  return {
    api: {
      info: (message, options) => show('info', message, options),
      warn: (message, options) => show('warn', message, options),
      error: (message, options) => show('error', message, options),
    },
    close: () => [...bound].forEach((id) => useNotifications().dismiss(id)),
  }
}
