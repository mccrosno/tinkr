import { describe, expect, test } from 'bun:test'
import { DapError } from '../src/debug/dap'
import { connectDap, settle } from './fakeDap'

describe('DapConnection requests', () => {
  test('a response resolves the request that has its sequence number', async () => {
    const { adapter, dap } = connectDap()
    adapter.answers.set('threads', { threads: [{ id: 1, name: 'main' }] })
    expect(await dap.request('threads')).toEqual({ threads: [{ id: 1, name: 'main' }] })
    expect(adapter.received[0]).toMatchObject({ type: 'request', command: 'threads', seq: 1 })
  })

  test('requests carry increasing sequence numbers and their arguments', async () => {
    const { adapter, dap } = connectDap()
    await dap.request('next', { threadId: 3 })
    await dap.request('stepIn', { threadId: 3 })
    expect(adapter.received.map((m) => m.seq)).toEqual([1, 2])
    expect(adapter.sent('next')[0]!.arguments).toEqual({ threadId: 3 })
  })

  test('a failed response rejects with the adapter’s own wording, its variables filled in', async () => {
    const { adapter, dap } = connectDap()
    adapter.answers.set('launch', (_args: unknown, message: any) => {
      adapter.fail(message, 'launch failed', { format: "Can't find {program}", variables: { program: 'main.py' } })
      return undefined
    })
    // The answer function sends its own response; the fake then adds an empty success that the connection ignores (already settled).
    await expect(dap.request('launch', {})).rejects.toThrow("Can't find main.py")
  })

  test('without a formatted error, the response message is used', async () => {
    const { adapter, dap } = connectDap()
    adapter.answers.set('evaluate', { error: 'not available' })
    const failure = await dap.request('evaluate', {}).catch((e) => e)
    expect(failure).toBeInstanceOf(DapError)
    expect(failure.message).toBe('not available')
    expect(failure.command).toBe('evaluate')
  })

  test('a request the adapter never answers times out', async () => {
    const { adapter, dap } = connectDap()
    adapter.silent.add('evaluate')
    await expect(dap.request('evaluate', {}, 30)).rejects.toThrow('took longer than')
  })

  test('requests still waiting when the adapter goes are rejected', async () => {
    const { adapter, dap } = connectDap()
    adapter.silent.add('continue')
    const waiting = dap.request('continue', {}).catch((e) => e)
    await settle()
    adapter.close(1)
    expect((await waiting).message).toContain('stopped before answering continue')
    await expect(dap.request('next')).rejects.toThrow('has stopped')
    expect(dap.closed).toBe(true)
  })

  test('responses split into pieces are put back together', async () => {
    const { adapter, dap } = connectDap()
    adapter.silent.add('stackTrace')
    const pending = dap.request('stackTrace', { threadId: 1 })
    await settle()
    adapter.send({ seq: 9, type: 'response', request_seq: 1, command: 'stackTrace', success: true, body: { stackFrames: [{ id: 1, name: 'ünï', line: 2, column: 1 }] } }, 7)
    expect((await pending).stackFrames[0].name).toBe('ünï')
  })
})

describe('DapConnection events and the adapter’s requests', () => {
  test('events reach their handlers, with an empty body when there is none', async () => {
    const { adapter, dap } = connectDap()
    const seen: unknown[] = []
    dap.onEvent('stopped', (b) => seen.push(b))
    dap.onEvent('initialized', (b) => seen.push(b))
    adapter.event('stopped', { reason: 'breakpoint', threadId: 1 })
    adapter.event('initialized')
    expect(seen).toEqual([{ reason: 'breakpoint', threadId: 1 }, {}])
  })

  test('a handler that throws is logged and the others still run', async () => {
    const lines: string[] = []
    const { adapter, dap } = connectDap(undefined, (l) => lines.push(l))
    let second = false
    dap.onEvent('output', () => {
      throw new Error('boom')
    })
    dap.onEvent('output', () => (second = true))
    adapter.event('output', { output: 'x' })
    expect(second).toBe(true)
    expect(lines.join()).toContain('boom')
  })

  test('the way to stop listening works', () => {
    const { adapter, dap } = connectDap()
    let count = 0
    const stop = dap.onEvent('output', () => count++)
    adapter.event('output', {})
    stop()
    adapter.event('output', {})
    expect(count).toBe(1)
  })

  test('the adapter’s requests are answered by a handler, with its result as the body', async () => {
    const { adapter, dap } = connectDap()
    dap.onRequest('runInTerminal', async (args) => ({ processId: args.args.length }))
    const seq = adapter.ask('runInTerminal', { args: ['node', 'a.js'], cwd: '.' })
    await settle()
    expect(adapter.answersSent()[0]).toMatchObject({ type: 'response', request_seq: seq, command: 'runInTerminal', success: true, body: { processId: 2 } })
  })

  test('a request without a handler is answered as unsupported, and one whose handler throws as failed', async () => {
    const { adapter, dap } = connectDap()
    dap.onRequest('startDebugging', () => {
      throw new Error('no room')
    })
    adapter.ask('unknownThing')
    adapter.ask('startDebugging', {})
    await settle()
    const [first, second] = adapter.answersSent()
    expect(first).toMatchObject({ success: false })
    expect(first!.message).toContain("doesn't handle unknownThing")
    expect(second).toMatchObject({ success: false, message: 'no room' })
  })

  test('the adapter’s own log lines are passed on', () => {
    const lines: string[] = []
    const { adapter } = connectDap(undefined, (l) => lines.push(l))
    adapter.log('listening\r\n\r\nready')
    expect(lines).toEqual(['listening', 'ready'])
  })
})

describe('DapConnection disconnect', () => {
  test('asks the adapter to disconnect, and stops the process if it stays', async () => {
    const { adapter, dap } = connectDap()
    await dap.disconnect({ terminateDebuggee: true }, 50)
    expect(adapter.sent('disconnect')[0]!.arguments).toEqual({ terminateDebuggee: true })
    expect(adapter.stopped).toBe(true)
    expect(dap.closed).toBe(true)
  })

  test('an adapter that does not answer is stopped anyway', async () => {
    const { adapter, dap } = connectDap()
    adapter.silent.add('disconnect')
    await dap.disconnect({}, 30)
    expect(adapter.stopped).toBe(true)
  })

  test('close listeners hear once, also when they join after the end', async () => {
    const { adapter, dap } = connectDap()
    let calls = 0
    dap.onClose(() => calls++)
    adapter.close(0)
    adapter.close(0)
    expect(calls).toBe(1)
    dap.onClose(() => calls++)
    await settle()
    expect(calls).toBe(2)
  })
})
