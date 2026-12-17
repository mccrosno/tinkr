import { describe, expect, test } from 'bun:test'
import { moveBreakpoints, setBreakpointsArguments, type BreakpointSource, type BreakpointSpec, type BreakpointState, type FunctionBreakpointSpec } from '../src/debug/breakpoints'
import { DebugSession, type DebugSessionEnv, type RunInTerminalArguments } from '../src/debug/session'
import { FakeAdapter, settle } from './fakeDap'

const bp = (path: string, line: number, extra: Partial<BreakpointSpec> = {}): BreakpointSpec => ({ id: `${path}:${line}`, path, line, enabled: true, ...extra })

class Store implements BreakpointSource {
  specs: BreakpointSpec[] = []
  functionSpecs: FunctionBreakpointSpec[] = []
  filters: string[] | null = null
  reports: { path: string; states: BreakpointState[] }[] = []
  files = () => [...new Set(this.specs.map((s) => s.path))]
  forFile = (path: string) => this.specs.filter((s) => s.path === path).sort((a, b) => a.line - b.line)
  functions = () => this.functionSpecs
  exceptionFilters = () => this.filters
  report(path: string, _specs: BreakpointSpec[], states: BreakpointState[]) { this.reports.push({ path, states }) }
  reportFunctions() {}
}

function setup(options: { store?: Store; configuration?: Record<string, unknown>; request?: 'launch' | 'attach' } = {}) {
  const adapter = new FakeAdapter()
  const store = options.store ?? new Store()
  const log: string[] = []
  const terminals: RunInTerminalArguments[] = []
  const children: { configuration: Record<string, unknown>; request: string }[] = []
  const env: DebugSessionEnv = {
    runInTerminal: async (args) => (terminals.push(args), { processId: 42 }),
    startChild: (configuration, request) => children.push({ configuration, request }),
    log: (line) => log.push(line),
  }
  // The usual adapter: says what it can do; `launch` is answered once `configurationDone` has come, as real ones do.
  adapter.answers.set('initialize', { supportsConfigurationDoneRequest: true, supportsConditionalBreakpoints: true, supportsLogPoints: true, supportsSetVariable: true, supportsFunctionBreakpoints: true, exceptionBreakpointFilters: [{ filter: 'uncaught', label: 'Uncaught', default: true }, { filter: 'raised', label: 'Raised' }] })
  adapter.answers.set('threads', { threads: [{ id: 1, name: 'MainThread' }] })
  adapter.answers.set('stackTrace', { stackFrames: [{ id: 10, name: 'add', source: { path: '/p/a.py' }, line: 2, column: 1 }, { id: 11, name: '<module>', source: { path: '/p/a.py' }, line: 5, column: 1 }] })
  adapter.answers.set('scopes', { scopes: [{ name: 'Locals', variablesReference: 100 }] })
  adapter.answers.set('variables', { variables: [{ name: 'a', value: '2', type: 'int', variablesReference: 0 }] })
  adapter.silent.add('launch')
  adapter.silent.add('attach')
  adapter.onMessage = (m) => {
    const begin = m.type === 'request' && (m.command === 'launch' || m.command === 'attach')
    if (begin) {
      adapter.event('initialized')
      // An adapter that has no `configurationDone` answers as soon as it is asked.
      const caps = adapter.answers.get('initialize') as { supportsConfigurationDoneRequest?: boolean } | undefined
      if (!caps?.supportsConfigurationDoneRequest) adapter.respond(m)
    }
    if (m.type === 'request' && m.command === 'configurationDone') adapter.respond(adapter.received.find((r) => r.command === 'launch' || r.command === 'attach')!)
  }
  const session = new DebugSession({ name: 'a.py', adapterId: 'python', transport: adapter, configuration: options.configuration ?? { program: '/p/a.py' }, request: options.request ?? 'launch', breakpoints: store, env, timeoutMs: 500 })
  return { adapter, store, session, log, terminals, children }
}

describe('starting', () => {
  test('follows the order the protocol asks for, and ends up running', async () => {
    const store = new Store()
    store.specs = [bp('/p/a.py', 2, { condition: 'a > 1' })]
    const { adapter, session } = setup({ store })
    await session.start()
    expect(adapter.received.filter((m) => m.type === 'request').map((m) => m.command)).toEqual(['initialize', 'launch', 'setBreakpoints', 'setFunctionBreakpoints', 'setExceptionBreakpoints', 'configurationDone'])
    expect(session.state).toBe('running')
    expect(session.capabilities.supportsLogPoints).toBe(true)
    expect(adapter.sent('initialize')[0]!.arguments).toMatchObject({ clientID: 'tinkr', linesStartAt1: true, pathFormat: 'path', supportsRunInTerminalRequest: true, supportsStartDebuggingRequest: true })
  })

  test('sends the launch configuration as it was given', async () => {
    const { adapter, session } = setup({ configuration: { program: '/p/a.py', args: ['-x'], console: 'integratedTerminal' } })
    await session.start()
    expect(adapter.sent('launch')[0]!.arguments).toEqual({ program: '/p/a.py', args: ['-x'], console: 'integratedTerminal' })
  })

  test('an attach sends attach, not launch', async () => {
    const { adapter, session } = setup({ request: 'attach', configuration: { port: 5678 } })
    await session.start()
    expect(adapter.sent('attach')).toHaveLength(1)
    expect(adapter.sent('launch')).toHaveLength(0)
  })

  test('an adapter that sends `initialized` only after answering launch still starts', async () => {
    const { adapter, session } = setup()
    adapter.onMessage = (m) => {
      if (m.type === 'request' && m.command === 'launch') {
        adapter.respond(m)
        adapter.event('initialized')
      }
    }
    await session.start()
    expect(session.state).toBe('running')
  })

  test('an adapter that sends `initialized` right behind its answer to initialize still starts', async () => {
    // The event arrives in the same read as the answer, before the session has moved on to listening for it (a plugin's adapter did this).
    const { adapter, session } = setup()
    const usual = adapter.onMessage
    adapter.onMessage = (m) => {
      if (m.type === 'request' && m.command === 'initialize') adapter.event('initialized')
      else usual(m)
    }
    await session.start()
    expect(session.state).toBe('running')
    expect(adapter.sent('configurationDone')).toHaveLength(1)
  })

  test('a launch the adapter refuses rejects with its words and ends the session', async () => {
    const { adapter, session } = setup()
    adapter.onMessage = (m) => {
      if (m.type === 'request' && m.command === 'launch') adapter.fail(m, 'bad', { format: "Can't find {file}", variables: { file: 'a.py' } })
    }
    await expect(session.start()).rejects.toThrow("Can't find a.py")
    expect(session.state).toBe('ended')
    expect(session.endInfo?.error).toContain("Can't find a.py")
  })

  test('without a configurationDone request, nothing is sent for it', async () => {
    const { adapter, session } = setup()
    adapter.answers.set('initialize', {})
    adapter.onMessage = (m) => {
      if (m.type === 'request' && m.command === 'launch') {
        adapter.event('initialized')
        adapter.respond(m)
      }
    }
    await session.start()
    expect(adapter.sent('configurationDone')).toHaveLength(0)
  })
})

describe('breakpoints', () => {
  test('are sent per file with only what the adapter supports, and what it says comes back', async () => {
    const store = new Store()
    store.specs = [bp('/p/a.py', 2, { condition: 'a > 1', hitCondition: '3', logMessage: 'hi {a}' }), bp('/p/a.py', 7, { enabled: false }), bp('/p/b.py', 1)]
    const { adapter, session } = setup({ store })
    adapter.answers.set('setBreakpoints', (args: any) => ({ breakpoints: args.breakpoints.map((b: any) => ({ verified: true, line: b.line === 2 ? 3 : b.line })) }))
    await session.start()
    const sent = adapter.sent('setBreakpoints')
    expect(sent).toHaveLength(2)
    // The hit condition isn't supported by this adapter (not in its capabilities), so it isn't sent.
    expect(sent[0]!.arguments.breakpoints).toEqual([{ line: 2, condition: 'a > 1', logMessage: 'hi {a}' }])
    expect(sent[0]!.arguments.source).toEqual({ path: '/p/a.py' })
    expect(store.reports[0]!.states).toEqual([{ verified: true, line: 3 }, { verified: false, message: 'Turned off' }])
    expect(store.reports[1]!.states).toEqual([{ verified: true }])
  })

  test('an adapter that fails a file’s breakpoints is not the end of the session', async () => {
    const store = new Store()
    store.specs = [bp('/p/a.py', 2)]
    const { adapter, session } = setup({ store })
    adapter.answers.set('setBreakpoints', { error: 'no such file' })
    await session.start()
    expect(session.state).toBe('running')
    expect(store.reports[0]!.states).toEqual([{ verified: false, message: 'no such file' }])
  })

  test('a change while running is sent again for that file only', async () => {
    const store = new Store()
    store.specs = [bp('/p/a.py', 2)]
    const { adapter, session } = setup({ store })
    await session.start()
    store.specs.push(bp('/p/a.py', 4))
    await session.breakpointsChanged('/p/a.py')
    const sent = adapter.sent('setBreakpoints')
    expect(sent).toHaveLength(2)
    expect(sent[1]!.arguments.breakpoints.map((b: any) => b.line)).toEqual([2, 4])
  })

  test('exception filters: the user’s choice, else the adapter’s defaults', async () => {
    const store = new Store()
    const first = setup({ store })
    await first.session.start()
    expect(first.adapter.sent('setExceptionBreakpoints')[0]!.arguments).toEqual({ filters: ['uncaught'] })
    store.filters = ['raised', 'uncaught']
    const second = setup({ store })
    await second.session.start()
    expect(second.adapter.sent('setExceptionBreakpoints')[0]!.arguments).toEqual({ filters: ['raised', 'uncaught'] })
  })

  test('setBreakpointsArguments leaves off what is off and what an adapter cannot do', () => {
    const { args, sent } = setBreakpointsArguments('/p/a.py', [bp('/p/a.py', 1, { condition: ' ' }), bp('/p/a.py', 2, { enabled: false }), bp('/p/a.py', 3, { condition: 'x' })], {})
    expect(args.breakpoints).toEqual([{ line: 1 }, { line: 3 }])
    expect(sent).toHaveLength(2)
  })

  test('moveBreakpoints follows an edit, and drops one that lands on another', () => {
    const list = [bp('/p/a.py', 2), bp('/p/a.py', 5), bp('/p/b.py', 2)]
    const moved = moveBreakpoints(list, '/p/a.py', (l) => (l >= 5 ? l + 3 : l))
    expect(moved.map((b) => [b.path, b.line])).toEqual([['/p/a.py', 2], ['/p/a.py', 8], ['/p/b.py', 2]])
    expect(moveBreakpoints(list, '/p/a.py', () => 4).map((b) => b.line)).toEqual([4, 2])
    expect(moveBreakpoints(list, '/p/a.py', () => 0).map((b) => b.path)).toEqual(['/p/b.py'])
  })
})

describe('stopping and stepping', () => {
  test('a stop loads the threads, the stack and the scopes, and tells the editor where', async () => {
    const { adapter, session } = setup()
    await session.start()
    const stops: unknown[] = []
    session.onDidStop((s) => stops.push({ path: s.frame?.path, line: s.frame?.line, reason: s.reason }))
    adapter.event('stopped', { reason: 'breakpoint', threadId: 1 })
    await settle()
    await settle()
    expect(session.state).toBe('stopped')
    expect(session.stopReason?.reason).toBe('breakpoint')
    expect(session.frames.map((f) => f.name)).toEqual(['add', '<module>'])
    expect(session.frameId).toBe(10)
    expect(session.scopes[0]!.name).toBe('Locals')
    expect(session.threads).toEqual([{ id: 1, name: 'MainThread', stopped: true }])
    expect(stops).toEqual([{ path: '/p/a.py', line: 2, reason: 'breakpoint' }])
    expect(await session.variables(100)).toEqual([{ name: 'a', value: '2', type: 'int', variablesReference: 0 }])
  })

  test('variables are asked for once while stopped, and again after a step', async () => {
    const { adapter, session } = setup()
    await session.start()
    adapter.event('stopped', { reason: 'step', threadId: 1 })
    await settle()
    await settle()
    await session.variables(100)
    await session.variables(100)
    expect(adapter.sent('variables')).toHaveLength(1)
    await session.next()
    expect(session.state).toBe('running')
    expect(session.frames).toEqual([])
    adapter.event('stopped', { reason: 'step', threadId: 1 })
    await settle()
    await settle()
    await session.variables(100)
    expect(adapter.sent('variables')).toHaveLength(2)
  })

  test('step commands name the thread, and only work while stopped', async () => {
    const { adapter, session } = setup()
    await session.start()
    await session.next()
    expect(adapter.sent('next')).toHaveLength(0)
    adapter.event('stopped', { reason: 'breakpoint', threadId: 1 })
    await settle()
    await settle()
    await session.stepIn()
    adapter.event('stopped', { reason: 'step', threadId: 1 })
    await settle()
    await settle()
    await session.stepOut()
    adapter.event('stopped', { reason: 'step', threadId: 1 })
    await settle()
    await settle()
    await session.continue()
    expect(adapter.sent('stepIn')[0]!.arguments).toEqual({ threadId: 1 })
    expect(adapter.sent('stepOut')).toHaveLength(1)
    expect(adapter.sent('continue')).toHaveLength(1)
  })

  test('a frame picked from the stack loads its scopes, evaluates there, and tells the editor', async () => {
    const { adapter, session } = setup()
    adapter.answers.set('evaluate', (args: any) => ({ result: `${args.expression}@${args.frameId}`, variablesReference: 0 }))
    await session.start()
    adapter.event('stopped', { reason: 'breakpoint', threadId: 1 })
    await settle()
    await settle()
    const stops: number[] = []
    session.onDidStop((s) => stops.push(s.frame!.line))
    await session.selectFrame(11)
    expect(session.frameId).toBe(11)
    expect(stops).toEqual([5])
    expect((await session.evaluate('x', 'watch')).result).toBe('x@11')
  })

  test('evaluating without a stop sends no frame', async () => {
    const { adapter, session } = setup()
    adapter.answers.set('evaluate', { result: '3', variablesReference: 0 })
    await session.start()
    await session.evaluate('1+2')
    expect(adapter.sent('evaluate')[0]!.arguments).toEqual({ expression: '1+2', context: 'repl' })
  })

  test('an exception stop fetches the exception', async () => {
    const { adapter, session } = setup()
    adapter.answers.set('initialize', { supportsConfigurationDoneRequest: true, supportsExceptionInfoRequest: true })
    adapter.answers.set('exceptionInfo', { exceptionId: 'ValueError', description: 'bad value', breakMode: 'always' })
    await session.start()
    adapter.event('stopped', { reason: 'exception', threadId: 1, text: 'ValueError: bad value' })
    await settle()
    await settle()
    expect(session.exception?.exceptionId).toBe('ValueError')
    expect(session.stopReason?.text).toBe('ValueError: bad value')
  })

  test('a stack frame in code the adapter made up has no file', async () => {
    const { adapter, session } = setup()
    adapter.answers.set('stackTrace', { stackFrames: [{ id: 1, name: 'eval', source: { sourceReference: 7 }, line: 1, column: 1 }] })
    await session.start()
    adapter.event('stopped', { reason: 'step', threadId: 1 })
    await settle()
    await settle()
    expect(session.frames[0]!.path).toBeNull()
  })
})

describe('output, the end and the adapter’s requests', () => {
  test('output is passed on, but telemetry is not', async () => {
    const { adapter, session } = setup()
    await session.start()
    const lines: string[] = []
    session.onOutput((o) => lines.push(o.output))
    adapter.event('output', { category: 'stdout', output: 'hello\n' })
    adapter.event('output', { category: 'telemetry', output: 'secret' })
    expect(lines).toEqual(['hello\n'])
  })

  test('a terminated event ends the session with the exit code, once', async () => {
    const { adapter, session } = setup()
    await session.start()
    const ends: unknown[] = []
    session.onDidEnd((e) => ends.push(e))
    adapter.event('exited', { exitCode: 3 })
    adapter.event('terminated')
    await settle()
    await settle()
    expect(session.state).toBe('ended')
    expect(ends).toEqual([{ exitCode: 3 }])
  })

  test('the adapter going away ends the session', async () => {
    const { adapter, session } = setup()
    await session.start()
    adapter.close(1)
    await settle()
    expect(session.state).toBe('ended')
    expect(session.alive).toBe(false)
  })

  test('stop disconnects, ending a program Tinkr started and leaving an attached one', async () => {
    const launched = setup()
    await launched.session.start()
    await launched.session.stop()
    expect(launched.adapter.sent('disconnect')[0]!.arguments).toEqual({ terminateDebuggee: true })
    expect(launched.session.state).toBe('ended')

    const attached = setup({ request: 'attach' })
    await attached.session.start()
    await attached.session.stop()
    expect(attached.adapter.sent('disconnect')[0]!.arguments).toEqual({ terminateDebuggee: false })
  })

  test('runInTerminal is handed to the environment and its answer sent back', async () => {
    const { adapter, session, terminals } = setup()
    await session.start()
    const seq = adapter.ask('runInTerminal', { kind: 'integrated', cwd: '/p', args: ['python', 'a.py'], env: { X: '1', Y: null } })
    await settle()
    expect(terminals).toEqual([{ kind: 'integrated', cwd: '/p', args: ['python', 'a.py'], env: { X: '1', Y: null } }])
    expect(adapter.answersSent().at(-1)).toMatchObject({ request_seq: seq, success: true, body: { processId: 42 } })
  })

  test('startDebugging asks the environment for a child session, with the request kind beside the configuration', async () => {
    const { adapter, session, children } = setup()
    await session.start()
    adapter.ask('startDebugging', { request: 'attach', configuration: { type: 'pwa-node', __pendingTargetId: 'x' } })
    await settle()
    expect(children).toEqual([{ request: 'attach', configuration: { type: 'pwa-node', __pendingTargetId: 'x' } }])
  })

  test('setVariable needs the adapter to support it', async () => {
    const { adapter, session } = setup()
    adapter.answers.set('setVariable', { value: '9', type: 'int' })
    await session.start()
    expect(await session.setVariable(100, 'a', '9')).toMatchObject({ name: 'a', value: '9' })
    adapter.answers.set('initialize', {})
    const plain = setup()
    plain.adapter.answers.set('initialize', {})
    await plain.session.start()
    await expect(plain.session.setVariable(100, 'a', '9')).rejects.toThrow('can’t change')
  })
})
