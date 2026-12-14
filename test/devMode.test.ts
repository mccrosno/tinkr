// Dev mode: errors of Tinkr's own interface reach the Console only when it is on.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { describeError, reportTinkrError, vueErrorHandler } from '../src/app/devMode'
import { prefs } from '../src/app/preferences'
import { logUncaught } from '../src/plugins/uncaught'
import { usePlugins } from '../src/stores/plugins'

let registry: ReturnType<typeof usePlugins>
beforeEach(() => {
  setActivePinia(createPinia())
  registry = usePlugins()
  prefs.devMode.set(false)
})

describe('dev mode', () => {
  test('is off by default and logs nothing', () => {
    expect(prefs.devMode.isDefault()).toBe(true)
    expect(reportTinkrError(new Error('boom'), 'event handler')).toBe(false)
    expect(registry.log).toHaveLength(0)
  })

  test('on, an error goes to the Console under "tinkr" with what was running', () => {
    prefs.devMode.set(true)
    expect(reportTinkrError(new TypeError('x.getBoundingClientRect is not a function'), 'native event handler')).toBe(true)
    expect(registry.log).toHaveLength(1)
    expect(registry.log[0]).toMatchObject({ plugin: 'tinkr', level: 'error' })
    expect(registry.log[0].text).toContain('native event handler: TypeError: x.getBoundingClientRect is not a function')
  })

  test('the same error in a burst is logged once, and again later', () => {
    prefs.devMode.set(true)
    const e = new Error('every frame')
    expect(reportTinkrError(e, '', 1000)).toBe(true)
    expect(reportTinkrError(e, '', 1500)).toBe(false)
    expect(reportTinkrError(e, '', 4000)).toBe(true)
    expect(registry.log).toHaveLength(2)
  })

  test('the harmless ResizeObserver message is ignored', () => {
    prefs.devMode.set(true)
    expect(reportTinkrError('ResizeObserver loop completed with undelivered notifications.')).toBe(false)
    expect(registry.log).toHaveLength(0)
  })

  test('an uncaught error that is not a plugin\'s is logged only in dev mode', () => {
    logUncaught(new Error('from Tinkr itself'))
    expect(registry.log).toHaveLength(0)
    prefs.devMode.set(true)
    logUncaught(new Error('from Tinkr itself, again'), 'http://localhost/src/x.ts:3')
    expect(registry.log).toHaveLength(1)
    expect(registry.log[0].plugin).toBe('tinkr')
    expect(registry.log[0].text).toContain('from Tinkr itself, again')
  })

  test("Vue's error handler logs the error and still writes it to the developer console", () => {
    prefs.devMode.set(true)
    const seen: unknown[] = []
    const original = console.error
    console.error = (...a: unknown[]) => void seen.push(...a)
    try {
      vueErrorHandler(new Error('in a handler'), null, 'native event handler')
    } finally {
      console.error = original
    }
    expect(seen).toHaveLength(1)
    expect(registry.log[0].text).toContain('native event handler: Error: in a handler')
  })

  test('non-Error values are described as text', () => {
    expect(describeError('plain')).toBe('plain')
    expect(describeError(new Error('m')).startsWith('Error: m')).toBe(true)
  })
})
