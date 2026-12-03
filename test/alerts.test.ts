// `api.alerts` and the store behind every toast and dialog: answers, what closes them,
// the timer and its holds, queuing and unloading. How they look needs a browser.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import type { AlertOptions } from '../src/plugins/api'
import { MAX_DIALOGS } from '../src/plugins/alerts'
import { createApi } from '../src/plugins/host'
import { closesOnClick, useNotifications, type Alert } from '../src/stores/notifications'

beforeEach(() => setActivePinia(createPinia()))

const plugin = () => createApi({ name: 'p', manifest: { name: 'p', displayName: 'Pinger' }, dir: null, builtIn: false })
const store = () => useNotifications()
const front = () => store().dialog!
const press = (alert: Alert, kind: 'confirm' | 'deny' | 'cancel') => alert.actions!.find((a) => a.kind === kind)!.run()
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('answers', () => {
  test('a dialog has "OK" and the plugin\'s name, and confirming says so', async () => {
    const shown = plugin().api.alerts.fire({ title: 'Hello' })
    expect(front()).toMatchObject({ source: 'Pinger', title: 'Hello', toast: false, ms: 0 })
    expect(front().actions!.map((a) => a.label)).toEqual(['OK'])
    press(front(), 'confirm')
    expect(await shown).toEqual({ isConfirmed: true, isDenied: false, isDismissed: false })
    expect(shown.active).toBe(false)
  })

  test('deny, cancel, escape and close() are told apart', async () => {
    const { alerts } = plugin().api
    const options: AlertOptions = { title: 'x', confirmButton: 'Yes', denyButton: 'No', cancelButton: 'Back' }
    const denied = alerts.fire(options)
    press(front(), 'deny')
    expect((await denied).isDenied).toBe(true)
    const cancelled = alerts.fire(options)
    press(front(), 'cancel')
    expect((await cancelled).dismiss).toBe('cancel')
    const escaped = alerts.fire(options)
    store().dismiss(front().id, 'escape')
    expect((await escaped).dismiss).toBe('escape')
    const closed = alerts.fire(options)
    closed.close()
    expect((await closed).dismiss).toBe('program')
    expect(store().alerts).toEqual([])
  })

  test("a field's value comes back, once it passes the check", async () => {
    const shown = plugin().api.alerts.fire({ input: 'text', validate: (v) => (v ? undefined : 'Say something') })
    press(front(), 'confirm')
    await wait(0)
    expect(front().input!.error).toBe('Say something')
    front().input!.value = 'hi'
    press(front(), 'confirm')
    expect(await shown).toMatchObject({ isConfirmed: true, value: 'hi' })
  })

  test('a check that throws keeps the alert open', async () => {
    const shown = plugin().api.alerts.fire({ input: 'checkbox', validate: () => { throw new Error('boom') } })
    press(front(), 'confirm')
    await wait(0)
    expect(shown.active).toBe(true)
  })

  test('a select starts on a real choice', () => {
    plugin().api.alerts.fire({ input: 'select', inputOptions: { a: 'A', b: 'B' }, inputValue: 'zzz' })
    expect(front().input!.value).toBe('a')
  })
})

describe('options', () => {
  test('mistakes are thrown, and nothing is shown', () => {
    const { alerts } = plugin().api
    for (const bad of [
      { icon: 'ding' },
      { position: 'middle' },
      { width: '10px; color: red' },
      { height: -1 },
      { timer: -5 },
      { input: 'password' },
      { input: 'select' },
      { confirmButton: ' ' },
      { mount: 'x' },
    ]) {
      expect(() => alerts.fire(bad as never)).toThrow()
    }
    expect(store().alerts).toEqual([])
  })

  test('place, size and classes reach the alert, and can be changed', () => {
    const shown = plugin().api.alerts.fire({ toast: true, title: 'x', position: 'top', width: 500, height: '30vh', className: { popup: 'mine' } })
    expect(store().toasts[0]).toMatchObject({ position: 'top', width: '500px', height: '30vh', className: 'mine' })
    expect(shown.update({ position: 'bottom-start', width: '20rem', icon: 'success' })).toBe(true)
    expect(store().toasts[0]).toMatchObject({ position: 'bottom-start', width: '20rem', level: 'success', title: 'x' })
  })

  test('an update keeps what was typed and the same content', () => {
    const mount = () => {}
    const shown = plugin().api.alerts.fire({ input: 'text', mount })
    const drawn = front().mount
    front().input!.value = 'typed'
    shown.update({ title: 'new' })
    expect(front().input!.value).toBe('typed')
    expect(front().mount).toBe(drawn)
  })
})

describe('closing on a click', () => {
  const clicks = (options: AlertOptions) => {
    plugin().api.alerts.fire(options)
    return closesOnClick(store().alerts.at(-1)!)
  }

  test('by default, unless it asks for something', () => {
    expect(clicks({ toast: true, title: 'x' })).toBe(true)
    expect(clicks({ title: 'x' })).toBe(true)
    expect(clicks({ toast: true, confirmButton: 'Go' })).toBe(false)
    expect(clicks({ toast: true, input: 'text' })).toBe(false)
    expect(clicks({ toast: true, mount: () => {} })).toBe(false)
    expect(clicks({ cancelButton: 'No', confirmButton: 'Yes' })).toBe(false)
    expect(clicks({ toast: true, confirmButton: 'Go', dismissOnClick: true })).toBe(true)
  })
})

describe('time', () => {
  test('toasts go after 5 seconds unless told; errors and dialogs stay', () => {
    const { alerts } = plugin().api
    alerts.fire({ toast: true })
    alerts.fire({ toast: true, icon: 'error' })
    alerts.fire({ toast: true, timer: 10 })
    alerts.fire({})
    expect(store().alerts.map((a) => a.ms)).toEqual([5000, 0, 1000, 0])
  })

  test('runs out, but not while held', async () => {
    const id = store().show({ level: 'info', text: 'x', duration: 40 })
    store().hold(id, 'hover', true)
    store().hold(id, 'typing', true)
    await wait(60)
    store().hold(id, 'hover', false)
    await wait(60)
    expect(store().toasts.length).toBe(1) // still typing
    store().hold(id, 'typing', false)
    await wait(60)
    expect(store().toasts.length).toBe(0)
  })

  test('a dialog waiting its turn uses none of it', async () => {
    const first = store().show({ toast: false, level: 'none', text: '1' })
    store().show({ toast: false, level: 'none', text: '2', duration: 40 })
    await wait(60)
    expect(store().alerts.length).toBe(2)
    store().dismiss(first)
    await wait(60)
    expect(store().alerts.length).toBe(0)
  })
})

describe('limits and unloading', () => {
  test('only so many dialogs from one plugin', async () => {
    const { alerts } = plugin().api
    for (let i = 0; i < MAX_DIALOGS; i++) alerts.fire({})
    expect((await alerts.fire({})).dismiss).toBe('replaced')
    expect(store().alerts.length).toBe(MAX_DIALOGS)
  })

  test('unloading answers what is open, and leaves a plain timed toast to finish', async () => {
    const handle = plugin()
    const { alerts } = handle.api
    const dialog = alerts.fire({})
    const asking = alerts.fire({ toast: true, confirmButton: 'Go' })
    const plain = alerts.fire({ toast: true, title: 'bye' })
    handle.disposeAll()
    expect((await dialog).dismiss).toBe('unload')
    expect((await asking).dismiss).toBe('unload')
    expect(plain.active).toBe(true)
    expect(store().alerts.length).toBe(1)
    expect((await alerts.fire({})).dismiss).toBe('unload')
  })
})
