// `api.sounds` and what plugins can do with notifications: checking, the user's
// settings, limits and cleanup, with the machine's audio faked.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { prefs } from '../src/app/preferences'
import { createApi } from '../src/plugins/host'
import { BUILT_IN_SOUNDS, MAX_AT_ONCE, readSource, type AudioOut } from '../src/sound/player'
import { useNotifications } from '../src/stores/notifications'
import { FakeFs } from './fakeFs'

beforeEach(() => setActivePinia(createPinia()))

function fakeAudio(ready = true) {
  const played: { volume: number; end: () => void }[] = []
  const out: AudioOut = {
    ready: async () => ready,
    decode: async (bytes) => bytes,
    tones: (_tones, volume, ended) => (played.push({ volume, end: ended }), ended),
    clip: (_clip, volume, ended) => (played.push({ volume, end: ended }), ended),
  }
  return { out, played }
}

const plugin = (audio: AudioOut = fakeAudio().out) =>
  createApi({ name: 'p', manifest: { name: 'p', displayName: 'Pinger' }, dir: null, builtIn: false }, new FakeFs({}), undefined, audio)

/** Let a sound get as far as playing. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('what can be played', () => {
  test('the built-in sounds are short, and differ', () => {
    const names = Object.keys(BUILT_IN_SOUNDS) as (keyof typeof BUILT_IN_SOUNDS)[]
    const read = names.map((name) => JSON.stringify(readSource(name)))
    expect(new Set(read).size).toBe(names.length)
    for (const tone of Object.values(BUILT_IN_SOUNDS).flat()) expect(tone.start + tone.length).toBeLessThan(1.5)
  })

  test('a mistake is thrown to the caller', () => {
    const { api } = plugin()
    expect(() => api.sounds.play('ding' as never)).toThrow(/no built-in sound/)
    expect(() => api.sounds.play({ notes: [] })).toThrow(/1 to 64/)
    expect(() => api.sounds.play({ notes: [{ frequency: 5, duration: 100 }] })).toThrow(/hertz/)
    expect(() => api.sounds.play({ notes: [{ frequency: 440, duration: 100, at: 30_000 }] })).toThrow(/within 30/)
  })

  test("a file must be inside the plugin's folder", () => {
    for (const file of ['../a.wav', 'a/../../b.wav', '/a.wav', 'https://x/a.wav', 'C:\\a.wav', '']) {
      expect(() => readSource({ file })).toThrow()
    }
    expect(readSource({ file: 'sounds/a.wav' })).toEqual({ file: 'sounds/a.wav' })
  })
})

describe('playing', () => {
  test("at the user's volume, times the plugin's own", async () => {
    const audio = fakeAudio()
    prefs.soundVolume.set(50)
    const sound = plugin(audio.out).api.sounds.play('done', { volume: 0.5 })
    await settle()
    expect(audio.played.map((p) => p.volume)).toEqual([0.25])
    audio.played[0]!.end()
    expect(await sound.done).toBe(true)
  })

  test('not at all when the user has sounds off', async () => {
    const audio = fakeAudio()
    prefs.soundEnabled.set(false)
    expect(await plugin(audio.out).api.sounds.play('done').done).toBe(false)
    expect(audio.played).toEqual([])
  })

  test('dropped while the window holds sound back', async () => {
    const audio = fakeAudio(false)
    expect(await plugin(audio.out).api.sounds.play('done').done).toBe(false)
    expect(audio.played).toEqual([])
  })

  test('stopped before it started, it never plays', async () => {
    const audio = fakeAudio()
    const sound = plugin(audio.out).api.sounds.play('done')
    sound.stop()
    await settle()
    expect(await sound.done).toBe(false)
    expect(audio.played).toEqual([])
  })

  test("only so many at once, and unloading stops them", async () => {
    const audio = fakeAudio()
    const handle = plugin(audio.out)
    const sounds = Array.from({ length: MAX_AT_ONCE + 1 }, () => handle.api.sounds.play('info'))
    await settle()
    expect(await sounds[0]!.done).toBe(false) // the oldest made room before it started
    expect(audio.played.length).toBe(MAX_AT_ONCE)
    handle.disposeAll()
    expect(await Promise.all(sounds.slice(1).map((s) => s.done))).toEqual(Array(MAX_AT_ONCE).fill(true))
    expect(await handle.api.sounds.play('info').done).toBe(false)
  })
})

describe("a plugin's notifications", () => {
  const toasts = () => useNotifications().toasts

  test("carry the plugin's name, and can be changed and dismissed", () => {
    const shown = plugin().api.notifications.info('Working', { duration: 0 })
    expect(toasts()[0]).toMatchObject({ source: 'Pinger', text: 'Working', level: 'info', duration: 0 })
    expect(shown.update('Done', { level: 'warn', duration: 2000 })).toBe(true)
    expect(toasts()[0]).toMatchObject({ text: 'Done', level: 'warn', duration: 2000 })
    shown.dismiss()
    expect(shown.active).toBe(false)
    expect(shown.update('again')).toBe(false)
    expect(toasts()).toEqual([])
  })

  test('check what they were given', () => {
    const { notifications } = plugin().api
    const run = () => {}
    expect(() => notifications.info('x', { duration: -1 })).toThrow(/duration/)
    expect(() => notifications.info('x', { actions: Array(4).fill({ label: 'a', run }) })).toThrow(/at most 3/)
    expect(() => notifications.info('x', { actions: [{ label: ' ', run }] })).toThrow(/label/)
    expect(() => notifications.info('x', { sound: 'nope' as never })).toThrow(/built-in/)
    expect(toasts()).toEqual([])
    notifications.info('x', { duration: 5 })
    expect(toasts()[0]!.duration).toBe(1000)
  })

  test('play their sound', async () => {
    const audio = fakeAudio()
    plugin(audio.out).api.notifications.error('Broke', { sound: 'error' })
    await settle()
    expect(audio.played.length).toBe(1)
  })

  test("a button's error stays in the plugin", () => {
    plugin().api.notifications.info('x', { actions: [{ label: 'Go', run: () => { throw new Error('boom') } }] })
    expect(() => toasts()[0]!.actions![0]!.run()).not.toThrow()
  })

  test('unloading takes down the ones with buttons or told to stay, not the rest', () => {
    const handle = plugin()
    const { notifications } = handle.api
    notifications.info('button', { actions: [{ label: 'Go', run: () => {} }] })
    notifications.info('stays', { duration: 0 })
    notifications.error('why it failed')
    handle.disposeAll()
    expect(toasts().map((t) => t.text)).toEqual(['why it failed'])
    // Said after unload: the words only.
    notifications.info('late', { duration: 0, actions: [{ label: 'Go', run: () => {} }] })
    expect(toasts()[1]!.actions).toBeUndefined()
    expect(toasts()[1]!.duration).toBeUndefined()
  })
})
