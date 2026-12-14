// The page's typed side of the host contract, against a fake bridge. The real bridge (electron/preload.cjs) needs Electron.

import { describe, expect, test } from 'bun:test'
import { FIRST_STREAM_ID, HOST_COMMAND_NAMES, type HostBridge, type HostReply } from '../shared/host'
import { createHost } from '../src/host/client'

/** A bridge that records what is invoked and answers from `reply`, and lets a test push events and stream messages. */
function fakeBridge(reply: (name: string, args: unknown) => HostReply = () => ({ v: undefined })) {
  const calls: { name: string; args: unknown }[] = []
  const events = new Map<string, Set<(payload: unknown) => void>>()
  const streams = new Map<number, (message: unknown) => void>()
  const bridge: HostBridge = {
    invoke: async (name, args) => (calls.push({ name, args }), reply(name, args)),
    onEvent(name, listener) {
      const set = events.get(name) ?? new Set()
      set.add(listener)
      events.set(name, set)
      return () => set.delete(listener)
    },
    onStream(id, listener) {
      streams.set(id, listener)
      return () => streams.delete(id)
    },
  }
  return {
    bridge,
    calls,
    pushEvent: (name: string, payload: unknown) => events.get(name)?.forEach((l) => l(payload)),
    pushStream: (id: number, message: unknown) => streams.get(id)?.(message),
    listening: () => ({ events: [...events.values()].reduce((n, s) => n + s.size, 0), streams: streams.size }),
  }
}

describe('host client', () => {
  test('every command in the contract is a function, grouped by area', () => {
    const { api } = createHost(fakeBridge().bridge)
    for (const name of HOST_COMMAND_NAMES) {
      const [area, command] = name.split('.') as [string, string]
      expect(typeof (api as unknown as Record<string, Record<string, unknown>>)[area]![command]).toBe('function')
    }
  })

  test('a call sends the full dotted name and its arguments, and resolves with the result', async () => {
    const f = fakeBridge(() => ({ v: 'hello' }))
    const { api } = createHost(f.bridge)
    expect(await api.fs.readText({ path: '/a/b.txt' })).toBe('hello')
    expect(f.calls).toEqual([{ name: 'fs.readText', args: { path: '/a/b.txt' } }])
  })

  test('a command with no arguments sends null', async () => {
    const f = fakeBridge(() => ({ v: 42 }))
    const { api } = createHost(f.bridge)
    expect(await api.sidecar.pid()).toBe(42)
    expect(f.calls).toEqual([{ name: 'sidecar.pid', args: null }])
  })

  test('a failure rejects with the plain string, not an Error', async () => {
    const { api } = createHost(fakeBridge(() => ({ e: 'forbidden path: /etc/passwd' })).bridge)
    const failure = await api.fs.readFile({ path: '/etc/passwd' }).then(
      () => undefined,
      (e: unknown) => e,
    )
    expect(failure).toBe('forbidden path: /etc/passwd')
    expect(String(failure)).toBe('forbidden path: /etc/passwd') // no "Error: " in front
  })

  test('a result of undefined (a command that answers nothing) is not mistaken for a failure', async () => {
    const { api } = createHost(fakeBridge(() => ({ v: undefined })).bridge)
    expect(await api.fs.mkdir({ path: '/x', recursive: true })).toBeUndefined()
  })

  test('events reach the listener with their payload, and stop after the returned function is called', () => {
    const f = fakeBridge()
    const { on } = createHost(f.bridge)
    const seen: string[] = []
    const off = on('sidecar.line', (line) => seen.push(line))
    f.pushEvent('sidecar.line', 'one')
    off()
    f.pushEvent('sidecar.line', 'two')
    expect(seen).toEqual(['one'])
    expect(f.listening().events).toBe(0)
  })

  test('streams get ids from FIRST_STREAM_ID up, each its own, and close() stops listening', () => {
    const f = fakeBridge()
    const { openStream } = createHost(f.bridge)
    const got: unknown[] = []
    const a = openStream('pty', (m) => got.push(['a', m]))
    const b = openStream('pty', (m) => got.push(['b', m]))
    expect([a.id, b.id]).toEqual([FIRST_STREAM_ID, FIRST_STREAM_ID + 1])
    f.pushStream(a.id, new Uint8Array([1]))
    f.pushStream(b.id, { exitCode: 0 })
    a.close()
    f.pushStream(a.id, new Uint8Array([2])) // nobody is listening any more
    expect(got).toEqual([
      ['a', new Uint8Array([1])],
      ['b', { exitCode: 0 }],
    ])
    expect(f.listening().streams).toBe(1)
  })
})
