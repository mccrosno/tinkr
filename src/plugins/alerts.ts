// `api.alerts`: a plugin's dialogs and toasts. This turns its options into what the store
// draws, works out the answer, and closes what's left when the plugin unloads. An alert
// always carries the plugin's name, so it can't pass for one of Tinkr's.

import { POSITIONS, useNotifications, type Alert, type AlertInput, type AlertLevel, type CloseReason, type ToastAction } from '../stores/notifications'
import type { AlertHandle, AlertOptions, AlertPromise, AlertResult, AlertsApi, SoundsApi } from './api'

/** A plugin's dialogs open or waiting at once. */
export const MAX_DIALOGS = 5
const MAX_LABEL = 40
const MIN_MS = 1000
const MAX_MS = 10 * 60 * 1000
const MAX_OPTIONS = 200
const ICONS: Record<string, AlertLevel> = { success: 'success', error: 'error', warning: 'warn', info: 'info', question: 'question' }
const INPUTS = ['text', 'textarea', 'select', 'checkbox']
const LENGTH = /^\d+(\.\d+)?(px|%|em|rem|vw|vh)$/

export interface PluginAlertOptions {
  /** The plugin's display name. */
  source: string
  sounds: Pick<SoundsApi, 'play'>
  disposed(): boolean
  /** Run a plugin's callback; its errors are logged under it and give `undefined`. */
  call<T>(what: string, fn: () => T): T | undefined
}

/** A number of pixels, or a CSS length. */
function length(value: unknown, name: string) {
  if (value === undefined) return undefined
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return `${value}px`
  if (typeof value === 'string' && LENGTH.test(value)) return value
  throw new Error(`"${name}" is a number of pixels or a length such as "60%" or "30rem"`)
}

const text = (value: unknown) => (typeof value === 'string' ? value : value === undefined ? undefined : String(value))

function inputOf(options: AlertOptions): AlertInput | undefined {
  const type = options.input
  if (type === undefined) return undefined
  if (!INPUTS.includes(type)) throw new Error(`"input" is one of ${INPUTS.join(', ')}`)
  let choices: AlertInput['options']
  if (type === 'select') {
    const entries = Object.entries(options.inputOptions ?? {})
    if (!entries.length || entries.length > MAX_OPTIONS) throw new Error(`a "select" input needs "inputOptions": { value: label }, at most ${MAX_OPTIONS}`)
    choices = entries.map(([value, label]) => ({ value, label: String(label) }))
  }
  const given = options.inputValue
  const value =
    type === 'checkbox' ? given === true : choices ? (choices.find((c) => c.value === given) ?? choices[0]!).value : typeof given === 'string' ? given : ''
  return { type, label: text(options.inputLabel), placeholder: text(options.inputPlaceholder), options: choices, value }
}

export function createAlerts(plugin: PluginAlertOptions): { api: AlertsApi; close(): void } {
  /** What's up, and how to settle each as unloaded. */
  const open = new Map<number, { toast: boolean; unload: () => void; keep: () => boolean }>()

  function fire(options: AlertOptions): AlertPromise {
    if (!options || typeof options !== 'object') throw new Error('fire takes { title?, text?, ... }')
    const toast = options.toast === true
    let current: AlertOptions = { ...options }
    let id: number | null = null
    let result: AlertResult | null = null
    let answer!: (result: AlertResult) => void
    const done = new Promise<AlertResult>((resolve) => (answer = resolve))

    const settle = (next: AlertResult) => {
      if (result) return
      result = next
      if (id !== null) open.delete(id)
      answer(next)
    }
    const dismissed = (why: AlertResult['dismiss']) => settle({ isConfirmed: false, isDenied: false, isDismissed: true, dismiss: why })

    const live = () => useNotifications().alerts.find((a) => a.id === id)

    // The same wrapper for the same function: a new one would draw the content again.
    let mounted: { given: AlertOptions['mount']; wrapped: Alert['mount'] } | null = null
    function mountOf(given: AlertOptions['mount']) {
      if (given === undefined) return undefined
      if (typeof given !== 'function') throw new Error('"mount" is a function of the element to draw into')
      if (mounted?.given !== given) {
        mounted = {
          given,
          wrapped: (el) => {
            const tidy = plugin.call('an alert mount function', () => given(el, handle))
            return typeof tidy === 'function' ? () => void plugin.call('an alert mount cleanup', tidy as () => void) : undefined
          },
        }
      }
      return mounted.wrapped
    }

    /** The button that answers: check the field first, then close. */
    async function accept(kind: 'confirm' | 'deny') {
      const alert = live()
      if (!alert) return
      const value = alert.input?.value
      if (kind === 'confirm' && alert.input && current.validate) {
        let problem: string | undefined | void
        try {
          problem = await current.validate(value!)
        } catch (e) {
          // Logged under the plugin. A check that broke doesn't let the value through.
          plugin.call('an alert validate function', () => {
            throw e
          })
          return
        }
        if (!live()) return
        if (typeof problem === 'string' && problem) return void (alert.input.error = problem)
      }
      settle({
        isConfirmed: kind === 'confirm',
        isDenied: kind === 'deny',
        isDismissed: false,
        ...(kind === 'confirm' && value !== undefined ? { value } : {}),
      })
      useNotifications().dismiss(alert.id, 'button')
    }

    function buttons(o: AlertOptions): ToastAction[] {
      const classes = o.className ?? {}
      // A dialog with nothing said about buttons has an "OK", or nobody could tell how to answer it.
      const lone = !toast && o.confirmButton === undefined && !o.cancelButton && !o.denyButton
      const confirm = lone ? 'OK' : o.confirmButton
      const make = (kind: 'confirm' | 'deny' | 'cancel', label: unknown, run: () => void, className?: string): ToastAction[] => {
        if (label === undefined || label === false) return []
        if (typeof label !== 'string' || !label.trim()) throw new Error(`"${kind}Button" is the button's text, or false for none`)
        return [{ kind, label: label.slice(0, MAX_LABEL), run, keepOpen: true, className }]
      }
      return [
        ...make('confirm', confirm, () => void accept('confirm'), classes.confirmButton),
        ...make('deny', o.denyButton, () => void accept('deny'), classes.denyButton),
        ...make('cancel', o.cancelButton, () => {
          dismissed('cancel')
          if (id !== null) useNotifications().dismiss(id, 'button')
        }, classes.cancelButton),
      ]
    }

    /** Everything the store draws, from the options. Throws for one that can't be used. */
    function build(o: AlertOptions): Omit<Alert, 'id' | 'toast' | 'onClose'> {
      if (o.icon !== undefined && !Object.hasOwn(ICONS, o.icon)) throw new Error(`"icon" is one of ${Object.keys(ICONS).join(', ')}`)
      if (o.position !== undefined && !POSITIONS.includes(o.position)) throw new Error(`"position" is one of ${POSITIONS.join(', ')}`)
      if (o.timer !== undefined && (typeof o.timer !== 'number' || !Number.isFinite(o.timer) || o.timer < 0)) {
        throw new Error('"timer" is a number of milliseconds, or 0 to stay until dismissed')
      }
      return {
        level: o.icon ? ICONS[o.icon]! : 'none',
        title: text(o.title),
        text: text(o.text) ?? '',
        source: plugin.source,
        actions: buttons(o),
        input: inputOf(o),
        mount: mountOf(o.mount),
        dismissOnClick: o.dismissOnClick,
        dismissOnEscape: o.dismissOnEscape,
        duration: o.timer === undefined ? undefined : o.timer === 0 ? 0 : Math.min(MAX_MS, Math.max(MIN_MS, o.timer)),
        timerBar: o.timerBar,
        position: o.position,
        width: length(o.width, 'width'),
        height: length(o.height, 'height'),
        className: text(o.className?.popup),
      }
    }

    const handle: AlertHandle = {
      get active() {
        return !!live()
      },
      update(changes) {
        const before = live()
        if (!before) return false
        const next = { ...current, ...changes, toast }
        const built = build(next)
        // What's been typed stays, unless the field itself was changed.
        if (before.input && built.input && !('input' in changes) && !('inputValue' in changes) && !('inputOptions' in changes)) {
          built.input.value = before.input.value
        }
        if (changes.sound !== undefined) plugin.sounds.play(changes.sound)
        current = next
        return useNotifications().update(before.id, built)
      },
      close() {
        if (id !== null) useNotifications().dismiss(id, 'program')
        dismissed('program')
      },
    }

    const promise: AlertPromise = Object.defineProperties(done as AlertPromise, {
      active: { get: () => handle.active },
      update: { value: handle.update },
      close: { value: handle.close },
    })

    const built = build(current) // a mistake in the options is thrown to the caller
    if (plugin.disposed()) {
      dismissed('unload')
      return promise
    }
    if (!toast && [...open.values()].filter((a) => !a.toast).length >= MAX_DIALOGS) {
      dismissed('replaced')
      return promise
    }
    if (options.sound !== undefined) plugin.sounds.play(options.sound)
    id = useNotifications().show({ ...built, toast, onClose: (reason: CloseReason) => dismissed(reason === 'button' ? 'cancel' : reason) })
    const shownId: number = id
    open.set(shownId, {
      toast,
      unload: () => {
        dismissed('unload')
        useNotifications().dismiss(shownId)
      },
      // A plain message with a time limit can finish by itself; anything that calls into the plugin can't.
      keep: () => {
        const a = live()
        return !!a && a.toast && !a.actions?.length && !a.mount && !a.input && !!a.ms
      },
    })
    return promise
  }

  return {
    api: { fire },
    close: () => [...open.values()].filter((a) => !a.keep()).forEach((a) => a.unload()),
  }
}
