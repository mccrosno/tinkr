// Event sounds: which agent events make one, the user's settings, what plugins can add
// or change, and what unloading puts back. The machine's audio is faked.

import { beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import type { AgentEvent, AgentProvider } from '../src/agent/types'
import { prefs } from '../src/app/preferences'
import { catalogSettings } from '../src/app/settingsCatalog'
import type { PluginManifest, TinkrApi } from '../src/plugins/api'
import { createApi } from '../src/plugins/host'
import { oldChimesRunning, startEventSounds } from '../src/sound/events'
import { BUILT_IN_SOUNDS, type AudioOut, type Tone } from '../src/sound/player'
import { useChat } from '../src/stores/chat'
import { usePlugins } from '../src/stores/plugins'
import { useSounds } from '../src/stores/sounds'
import { FakeFs } from './fakeFs'

beforeEach(() => setActivePinia(createPinia()))

/** What was played, as each sound's first pitch (enough to tell them apart). */
function fakeAudio() {
  const heard: number[] = []
  const out: AudioOut = {
    ready: async () => true,
    decode: async (bytes) => bytes,
    tones: (tones: Tone[], _volume, ended) => (heard.push(tones[0]!.frequency), ended),
    clip: (_clip, _volume, ended) => ended,
  }
  return { out, heard }
}

const pitch = (name: keyof typeof BUILT_IN_SOUNDS) => BUILT_IN_SOUNDS[name][0]!.frequency
const notes = (frequency: number) => ({ notes: [{ frequency, duration: 100 }] })
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const plugin = (name: string, audio: AudioOut = fakeAudio().out) =>
  createApi({ name, manifest: { name, displayName: name.toUpperCase() }, dir: null, builtIn: false }, new FakeFs({}), undefined, audio)

/** The chat store on a fake agent, with a turn running and the sounds listening. */
async function running({ focused = false, chatPanel = true } = {}) {
  const audio = fakeAudio()
  let emit: (e: AgentEvent) => void = () => {}
  const provider = {
    onEvent: (listener: (e: AgentEvent) => void) => {
      emit = listener
      return () => {}
    },
    // Without a status that says Claude Code is there, the chat won't send.
    connect: async () => {
      emit({ type: 'connected' })
      emit({ type: 'status', cli: { state: 'ok', path: '/claude', version: '2.1.331' }, auth: { state: 'subscription', plan: 'Claude Pro' }, models: [] })
    },
    send: async () => 't1',
    listChats: async () => [],
  } as unknown as AgentProvider
  const chat = useChat()
  await chat.connect(provider)
  if (chatPanel) usePlugins().panels.set('chat', { visible: true } as never)
  startEventSounds({ out: audio.out, hasFocus: () => focused })
  await chat.send('hello')
  const finish = (outcome: 'success' | 'aborted' | 'error') => emit({ type: 'turnFinished', turnId: 't1', sessionId: 's', outcome, durationMs: 1 })
  const ask = () => emit({ type: 'permissionRequest', turnId: 't1', requestId: 'r', toolName: 'Bash', summary: 'ls' } as AgentEvent)
  const parked = () => emit({ type: 'replyFinished', turnId: 't1' })
  return { ...audio, emit, finish, ask, parked }
}

const turnOn = (id: string) => useSounds().prefsFor(id).enabled.set(true)

describe("Tinkr's events", () => {
  test('all three are on until the user says otherwise', async () => {
    const run = await running()
    run.ask()
    run.finish('success')
    await settle()
    expect(run.heard).toEqual([pitch('attention'), pitch('done')])
  })

  test('an answer that leaves a background task running plays the "done" sound at once', async () => {
    const run = await running()
    run.parked()
    await settle()
    expect(run.heard).toEqual([pitch('done')])
  })

  test('an event the user turns off stays quiet', async () => {
    useSounds().prefsFor('done').enabled.set(false)
    const run = await running()
    run.finish('success')
    await settle()
    expect(run.heard).toEqual([])
  })

  test.each([
    ['success', [pitch('done')]],
    ['error', [pitch('error')]],
    ['aborted', []],
  ] as const)('a reply that ends in "%s"', async (outcome, heard) => {
    turnOn('done')
    turnOn('error')
    const run = await running()
    run.finish(outcome)
    await settle()
    expect(run.heard).toEqual([...heard])
  })

  test('an agent that dies mid-reply is an error; one that goes while idle is not', async () => {
    turnOn('error')
    const run = await running()
    run.emit({ type: 'disconnected', reason: 'gone' })
    run.emit({ type: 'disconnected', reason: 'still gone' })
    await settle()
    expect(run.heard).toEqual([pitch('error')])
  })

  test.each([
    ['in front, chat in view', { focused: true }, 0],
    ['not in front', { focused: false }, 1],
    ['in front, chat panel closed', { focused: true, chatPanel: false }, 1],
  ] as const)('"only when I\'m not looking": %s', async (_what, options, count) => {
    prefs.soundOnlyWhenAway.set(true)
    const run = await running(options)
    run.ask()
    await settle()
    expect(run.heard.length).toBe(count)
  })

  test('the switch for all sounds still wins', async () => {
    prefs.soundEnabled.set(false)
    const run = await running()
    run.ask()
    await settle()
    expect(run.heard).toEqual([])
  })

  test('quiet while Chimes 1 is running, not for Chimes 2 or when it is off', async () => {
    const chimes = (version: string, state: 'active' | 'disabled') =>
      usePlugins().upsertPlugin({ name: 'chimes', manifest: { name: 'chimes', version }, builtIn: false, dir: null, state })
    const run = await running()
    chimes('1.0.0', 'active')
    expect(oldChimesRunning()).toBe(true)
    run.ask()
    await settle()
    expect(run.heard).toEqual([])
    chimes('1.0.0', 'disabled')
    expect(oldChimesRunning()).toBe(false)
    chimes('2.0.0', 'active')
    expect(oldChimesRunning()).toBe(false)
  })
})

describe('plugins and event sounds', () => {
  test('a sound they register can be chosen; unloading plays the default and keeps the choice', async () => {
    const handle = plugin('p')
    handle.api.sounds.register({ id: 'bell', title: 'Bell', source: notes(500) })
    const store = useSounds()
    store.prefsFor('attention').sound.set('p.bell')
    const run = await running()
    run.ask()
    await settle()
    handle.disposeAll()
    expect(store.sound('p.bell')).toBeNull()
    expect(store.prefsFor('attention').sound.get()).toBe('p.bell')
    run.ask()
    await settle()
    expect(run.heard).toEqual([500, pitch('attention')])
  })

  test("setEventSound changes the default, never the switch, and the user's choice wins", async () => {
    const handle = plugin('p')
    handle.api.sounds.register({ id: 'bell', title: 'Bell', source: notes(500) })
    handle.api.sounds.setEventSound('done', 'bell')
    handle.api.sounds.setEventSound('attention', notes(600))
    const store = useSounds()
    expect(store.prefsFor('done').enabled.get()).toBe(true) // the plugin changes the sound, never the switch
    expect(store.defaultLabel('attention')).toBe('Default (from P)')
    const run = await running()
    run.ask()
    await settle()
    store.prefsFor('attention').sound.set('info')
    run.ask()
    await settle()
    store.prefsFor('attention').sound.reset()
    handle.disposeAll()
    run.ask()
    await settle()
    expect(run.heard).toEqual([600, pitch('info'), pitch('attention')])
  })

  test('two on one event: the first by name, whichever loaded first, and the Console says so', () => {
    const playing = () => (useSounds().clipFor('done') as { tones: Tone[] }).tones[0]!.frequency
    const b = plugin('b')
    b.api.sounds.setEventSound('done', notes(200))
    const a = plugin('a')
    a.api.sounds.setEventSound('done', notes(100))
    expect(playing()).toBe(100)
    expect(usePlugins().log.at(-1)).toMatchObject({ plugin: 'b', level: 'warn', text: expect.stringContaining('"A" is used') })
    // A reload of the loser changes nothing; unloading the winner hands over.
    b.disposeAll()
    plugin('b').api.sounds.setEventSound('done', notes(200))
    expect(playing()).toBe(100)
    a.disposeAll()
    expect(playing()).toBe(200)
  })

  test('their own events get a switch and a picker, and go with the plugin', async () => {
    const audio = fakeAudio()
    const handle = plugin('p', audio.out)
    const event = handle.api.sounds.registerEvent({ id: 'built', title: 'A build finishes', sound: notes(700) })
    const keys = () => catalogSettings().map((s) => s.key)
    expect(keys()).toContain('sound.events.p.built.enabled')
    expect(keys()).toContain('sound.events.p.built.sound')
    event.play()
    await settle()
    useSounds().prefsFor('p.built').sound.set('done')
    event.play()
    await settle()
    useSounds().prefsFor('p.built').enabled.set(false)
    expect(await event.play().done).toBe(false)
    expect(audio.heard).toEqual([700, pitch('done')])
    handle.disposeAll()
    expect(keys()).not.toContain('sound.events.p.built.enabled')
    expect(useSounds().event('p.built')).toBeNull()
  })

  test('an event can start off, and a disposed one plays nothing', async () => {
    const { api } = plugin('p')
    const quiet = api.sounds.registerEvent({ id: 'quiet', title: 'Quiet', sound: 'info', defaultOn: false })
    expect(await quiet.play().done).toBe(false)
    useSounds().prefsFor('p.quiet').enabled.set(true)
    quiet.dispose()
    expect(await quiet.play().done).toBe(false)
  })

  test('mistakes are thrown', () => {
    const { sounds } = plugin('p').api
    plugin('q').api.sounds.register({ id: 'theirs', title: 'Theirs', source: 'info' })
    expect(() => sounds.register({ id: 'done', title: 'x', source: 'info' })).toThrow(/Tinkr uses it/)
    expect(() => sounds.register({ id: 'a.b', title: 'x', source: 'info' })).toThrow(/"id"/)
    expect(() => sounds.register({ id: 'a', title: ' ', source: 'info' })).toThrow(/title/)
    expect(() => sounds.register({ id: 'a', title: 'A', source: { file: '../x.wav' } })).toThrow()
    expect(() => sounds.registerEvent({ id: 'error', title: 'x', sound: 'info' })).toThrow(/Tinkr uses it/)
    expect(() => sounds.setEventSound('saved' as never, 'info')).toThrow(/no built-in sound event/)
    // Another plugin's sound isn't this one's to set.
    expect(() => sounds.setEventSound('done', 'q.theirs')).toThrow(/no built-in sound/)
    sounds.register({ id: 'a', title: 'A', source: 'info' })
    expect(() => sounds.register({ id: 'a', title: 'A', source: 'info' })).toThrow(/already registered/)
  })

  test('the Chimes example sets all three events with sounds of its own', async () => {
    const folder = join(import.meta.dir, '..', 'examples', 'plugins', 'chimes')
    const manifest = JSON.parse(readFileSync(join(folder, 'plugin.json'), 'utf8')) as PluginManifest
    const { activate } = (await import(join(folder, 'index.js'))) as { activate(api: TinkrApi): void }
    const handle = createApi({ name: 'chimes', manifest, dir: null, builtIn: false }, new FakeFs({}), undefined, fakeAudio().out)
    activate(handle.api)
    const store = useSounds()
    for (const id of ['done', 'error', 'attention']) expect(store.defaultLabel(id)).toBe('Default (from Chimes)')
    expect(store.sounds.filter((s) => s.from === 'Chimes').length).toBe(3)
    handle.disposeAll()
    expect(store.sounds.filter((s) => s.from).length).toBe(0)
  })
})
