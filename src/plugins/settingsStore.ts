// `api.settings.store(name, defaults)`: a plugin's own data (panel state, last-used
// options) kept in settings.json with writes batched. A plugin that saved on every
// keystroke made Tinkr rewrite and re-read the whole file for each one; here `set` changes
// the value in memory and tells listeners at once, and the file is written once the
// changes stop for QUIET_MS (or after MAX_WAIT_MS of constant changes). Plain logic,
// with the file and the clock behind `Backend` so it's tested without either.

import type { Disposable } from './api'

export const QUIET_MS = 400
export const MAX_WAIT_MS = 2500

export interface Backend {
  /** The stored value, or undefined. */
  read(key: string): unknown
  write(key: string, value: unknown): Promise<void>
  /** Something other than this store changed `key` (the file was edited, Settings changed it). */
  onExternal(key: string, listener: () => void): Disposable
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(timer: unknown): void
  now(): number
  /** A line in the plugin's Console. */
  warn(message: string): void
}

type Values = Record<string, unknown>

const isRecord = (v: unknown): v is Values => !!v && typeof v === 'object' && !Array.isArray(v)

export function jsonEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  return JSON.stringify(a) === JSON.stringify(b)
}

export interface SettingsStore<T extends Values> {
  get(): Readonly<T>
  set(patch: Partial<T>): void
  reset(): void
  flush(): Promise<void>
  onDidChange(listener: (value: Readonly<T>, changed: string[]) => void): Disposable
}

export function createStore<T extends Values>(key: string, defaults: T, backend: Backend): SettingsStore<T> & { dispose(): void } {
  if (!isRecord(defaults)) throw new Error('settings.store: the defaults are an object')
  let value: T = merge(defaults, backend.read(key))
  let dirty = false
  let timer: unknown = null
  let firstDirtyAt = 0
  let writing: Promise<void> = Promise.resolve()
  const listeners = new Set<(value: Readonly<T>, changed: string[]) => void>()
  let gone = false

  function merge(base: T, stored: unknown): T {
    return isRecord(stored) ? ({ ...base, ...stored } as T) : { ...base }
  }

  function notify(changed: string[]) {
    if (!changed.length) return
    for (const listener of [...listeners]) {
      try {
        listener(value, changed)
      } catch (e) {
        backend.warn(`a settings.store listener failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`)
      }
    }
  }

  function schedule() {
    const now = backend.now()
    if (!dirty) firstDirtyAt = now
    dirty = true
    if (timer !== null) backend.clearTimer(timer)
    // Wait for quiet, but never longer than MAX_WAIT_MS since the first unsaved change.
    const wait = Math.max(0, Math.min(QUIET_MS, firstDirtyAt + MAX_WAIT_MS - now))
    timer = backend.setTimer(() => void write(), wait)
  }

  function write(): Promise<void> {
    if (timer !== null) backend.clearTimer(timer)
    timer = null
    if (!dirty) return writing
    dirty = false
    const snapshot = value
    writing = writing
      .then(() => backend.write(key, snapshot))
      .catch((e) => backend.warn(`couldn't save "${key}": ${e instanceof Error ? e.message : String(e)}`))
    return writing
  }

  // A change from outside (settings.json edited by hand) replaces what's in memory, unless
  // it's only our own write coming back.
  const external = backend.onExternal(key, () => {
    if (gone) return
    const stored = merge(defaults, backend.read(key))
    if (jsonEqual(stored, value)) return
    if (dirty) return // our unsaved changes win; they will be written over it
    const changed = Object.keys({ ...stored, ...value }).filter((k) => !jsonEqual(stored[k], value[k]))
    value = stored
    notify(changed)
  })

  return {
    get: () => value,
    set(patch) {
      if (gone) return
      if (!isRecord(patch)) throw new Error('settings.store.set takes an object of changes')
      const changed = Object.keys(patch).filter((k) => !jsonEqual(value[k], patch[k]))
      if (!changed.length) return
      value = { ...value, ...patch }
      notify(changed)
      schedule()
    },
    reset() {
      if (gone) return
      const changed = Object.keys({ ...defaults, ...value }).filter((k) => !jsonEqual(value[k], defaults[k]))
      value = { ...defaults }
      notify(changed)
      schedule()
    },
    flush: () => write(),
    onDidChange(listener) {
      listeners.add(listener)
      return { dispose: () => void listeners.delete(listener) }
    },
    /** On unload: save what's waiting, then stop listening. */
    dispose() {
      if (gone) return
      void write()
      gone = true
      external.dispose()
      listeners.clear()
    },
  }
}
