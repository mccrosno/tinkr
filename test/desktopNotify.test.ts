import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import type { AgentEvent, AgentProvider } from '../src/agent/types'
import { notifyEventPref, prefs } from '../src/app/preferences'
import { inFront, noticeText, shouldNotify, startDesktopNotifications } from '../src/app/desktopNotify'
import { BUILT_IN_EVENTS } from '../src/sound/catalog'
import { useChat } from '../src/stores/chat'
import { useSettings } from '../src/stores/settings'

describe('inFront', () => {
  test('a focused window is in front anywhere', () => expect(inFront({ hasFocus: true, visible: true, linux: false })).toBe(true))
  test('on Linux a showing window counts, focused or not', () => expect(inFront({ hasFocus: false, visible: true, linux: true })).toBe(true))
  test('elsewhere a showing window that has lost focus is away', () => expect(inFront({ hasFocus: false, visible: true, linux: false })).toBe(false))
  test('a hidden window is away on Linux too', () => expect(inFront({ hasFocus: false, visible: false, linux: true })).toBe(false))
})

describe('shouldNotify', () => {
  const on = { enabled: true, eventOn: true, onlyWhenAway: true, focused: false }
  test('away, with everything on: yes', () => expect(shouldNotify(on)).toBe(true))
  test('while Tinkr is in front: no, unless asked for always', () => {
    expect(shouldNotify({ ...on, focused: true })).toBe(false)
    expect(shouldNotify({ ...on, focused: true, onlyWhenAway: false })).toBe(true)
  })
  test('switched off, as a whole or for the event: no', () => {
    expect(shouldNotify({ ...on, enabled: false })).toBe(false)
    expect(shouldNotify({ ...on, eventOn: false })).toBe(false)
  })
})

describe('what a notification says', () => {
  test('what happened, with the chat under it', () => {
    expect(noticeText('Claude finished', 'Fix the header')).toEqual({ title: 'Claude finished', body: 'Fix the header' })
    expect(noticeText('Claude finished', '')).toEqual({ title: 'Claude finished', body: 'Tinkr' })
  })
  test('every built-in event has its words', () => {
    for (const e of Object.values(BUILT_IN_EVENTS)) expect(e.notice.length).toBeGreaterThan(0)
  })
})

describe('the settings', () => {
  beforeEach(() => setActivePinia(createPinia()))
  test('notifications are on by default, only while away, for every event', () => {
    expect(prefs.notifyEnabled.get()).toBe(true)
    expect(prefs.notifyOnlyWhenAway.get()).toBe(true)
    for (const id of Object.keys(BUILT_IN_EVENTS)) expect(notifyEventPref(id).get()).toBe(true)
  })
  test('one event can be turned off on its own', () => {
    notifyEventPref('done').set(false)
    expect(notifyEventPref('done').get()).toBe(false)
    expect(notifyEventPref('error').get()).toBe(true)
    expect(useSettings().appValue('notify.events.done', true)).toBe(false)
  })
})

describe('startDesktopNotifications', () => {
  beforeEach(() => setActivePinia(createPinia()))

  /** The chat store on a fake agent with one running turn, and the notifier listening. */
  async function running(hasFocus: () => boolean) {
    const sent: { title: string; body: string }[] = []
    let emit: (e: AgentEvent) => void = () => {}
    const provider = {
      onEvent: (listener: (e: AgentEvent) => void) => {
        emit = listener
        return () => {}
      },
      connect: async () => {
        emit({ type: 'connected' })
        emit({ type: 'status', cli: { state: 'ok', path: '/claude', version: '2.1.331' }, auth: { state: 'subscription', plan: 'Claude Pro' }, models: [] })
      },
      send: async () => 't1',
      listChats: async () => [],
    } as unknown as AgentProvider
    const chat = useChat()
    await chat.connect(provider)
    startDesktopNotifications({ send: (n) => void sent.push(n), hasFocus })
    await chat.send('Fix the header')
    emit({ type: 'turnStarted', turnId: 't1', sessionId: 's1', model: 'm' } as AgentEvent)
    const finish = (outcome: 'success' | 'aborted' | 'error') => emit({ type: 'turnFinished', turnId: 't1', sessionId: 's1', outcome, durationMs: 1 })
    const ask = () => emit({ type: 'permissionRequest', turnId: 't1', requestId: 'r', toolName: 'Bash', summary: 'ls' } as AgentEvent)
    const parked = () => emit({ type: 'replyFinished', turnId: 't1' })
    return { sent, finish, ask, parked }
  }

  test('an answer that leaves a background task running says "finished" without waiting for the turn to end', async () => {
    const run = await running(() => false)
    run.parked()
    expect(run.sent.map((n) => n.title)).toEqual(['Claude finished'])
    expect(run.sent[0]!.body).toBe('Fix the header')
  })

  test('a finished reply, a question and an error each send one while away, named for the chat', async () => {
    const run = await running(() => false)
    run.ask()
    run.finish('success')
    expect(run.sent.map((n) => n.title)).toEqual(['Claude is waiting for you', 'Claude finished'])
    expect(run.sent[0]!.body).toBe('Fix the header')
  })

  test('an error says so; stopping a reply yourself says nothing', async () => {
    const stopped = await running(() => false)
    stopped.finish('aborted')
    expect(stopped.sent).toEqual([])
    setActivePinia(createPinia())
    const failed = await running(() => false)
    failed.finish('error')
    expect(failed.sent.map((n) => n.title)).toEqual(['A reply ended in an error'])
  })

  test('none while Tinkr is in front, unless the user asked for always', async () => {
    const front = await running(() => true)
    front.finish('success')
    expect(front.sent).toEqual([])
    setActivePinia(createPinia())
    prefs.notifyOnlyWhenAway.set(false)
    const always = await running(() => true)
    always.finish('success')
    expect(always.sent.map((n) => n.title)).toEqual(['Claude finished'])
  })

  test('none when switched off, whole or for that event', async () => {
    prefs.notifyEnabled.set(false)
    const off = await running(() => false)
    off.finish('success')
    expect(off.sent).toEqual([])
    setActivePinia(createPinia())
    notifyEventPref('done').set(false)
    const one = await running(() => false)
    one.ask()
    one.finish('success')
    expect(one.sent.map((n) => n.title)).toEqual(['Claude is waiting for you'])
  })
})
