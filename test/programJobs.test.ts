// `api.programs.spawn` (since 3.0.0) with a fake runner standing in for Rust: streaming,
// cancelling, unloading, surviving a reload, permissions and the output limits.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import type { PluginManifest, ProgramExit, ProgramOutput } from '../src/plugins/api'
import { createApi } from '../src/plugins/host'
import { createSpawnApi, KEEP_ENDED_MS, KEEP_OUTPUT, MAX_ENDED, MAX_SPAWN_TIMEOUT_MS, ProgramJobs, programJobs, RECENT_OUTPUT, WRITE_PIECE, type SpawnHost } from '../src/plugins/programJobs'
import { readRuns, spawnDecoder, type ProgramRunner, type SpawnEvent, type SpawnExit, type SpawnRequest } from '../src/plugins/programs'
import { usePlugins } from '../src/stores/plugins'
import { useWorkspace } from '../src/stores/workspace'
import { FakeFs } from './fakeFs'

/** A runner whose programs the test drives: what they print, and when they end. */
class FakeRunner {
  started: { id: number; request: SpawnRequest; emit: (event: SpawnEvent) => void }[] = []
  cancelled: number[] = []
  /** What was written to each program's input, in order, and which inputs were closed. */
  written: { id: number; data: Uint8Array | string }[] = []
  closed: number[] = []
  /** When set, `write` fails with this. */
  writeFails: string | null = null
  /** When set, `spawn` waits for `release()` before saying it has started. */
  holdStart = false
  /** When set, `spawn` fails with this. */
  failWith: string | null = null
  private waiting: (() => void)[] = []
  private nextId = 100

  readonly runner: ProgramRunner = Object.assign(async () => ({ code: 0, stdout: '', stderr: '', truncated: false }), {
    spawn: async (request: SpawnRequest, emit: (event: SpawnEvent) => void) => {
      if (this.failWith) throw new Error(this.failWith)
      const id = this.nextId++
      this.started.push({ id, request, emit })
      if (this.holdStart) await new Promise<void>((resolve) => this.waiting.push(resolve))
      return { id, pid: id + 1000 }
    },
    write: async (id: number, data: Uint8Array | string) => {
      if (this.writeFails) throw new Error(this.writeFails)
      await new Promise((resolve) => setTimeout(resolve, 1)) // a write takes a moment; the next one must still come after it
      this.written.push({ id, data })
    },
    closeStdin: async (id: number) => {
      this.closed.push(id)
    },
    cancel: async (id: number) => {
      this.cancelled.push(id)
      // Rust answers, then the exit follows on the channel.
      const program = this.started.find((p) => p.id === id)
      setTimeout(() => program?.emit({ type: 'exit', code: null, signal: 'SIGTERM', cancelled: true, timedOut: false }), 1)
    },
  })

  release() {
    for (const go of this.waiting.splice(0)) go()
  }

  /** The program started last. */
  get last() {
    return this.started.at(-1)!
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

let fake: FakeRunner
/** This test's plugin: the job list outlives a test, as it outlives a plugin's reload. */
let sim = ''
let tests = 0
const apiFor = (name: string, permissions: PluginManifest['permissions'] = ['run:godot']) =>
  createApi({ name, manifest: { name, permissions }, dir: null, builtIn: false }, new FakeFs({}), fake.runner)

const out = (text: string): SpawnEvent => ({ type: 'output', stream: 'stdout', text })
const exitWith = (code: number): SpawnEvent => ({ type: 'exit', code, signal: null, cancelled: false, timedOut: false })

beforeEach(() => {
  setActivePinia(createPinia())
  fake = new FakeRunner()
  sim = `sim${++tests}`
})

describe('api.programs.spawn', () => {
  test('output reaches listeners in order, then the exit, and done has all of it', async () => {
    const { api } = apiFor(sim)
    const job = api.programs.spawn('godot', ['--headless'])
    const seen: (ProgramOutput | ProgramExit)[] = []
    job.onOutput((chunk) => seen.push(chunk))
    job.onExit((exit) => seen.push(exit))
    await tick()
    expect(fake.last.request).toEqual({ program: 'godot', args: ['--headless'], cwd: null, input: null, timeoutMs: null })
    expect(job.pid).toBe(fake.last.id + 1000)
    fake.last.emit(out('a\n'))
    fake.last.emit({ type: 'output', stream: 'stderr', text: 'warn\n' })
    fake.last.emit(out('b\n'))
    fake.last.emit(exitWith(0))
    fake.last.emit(out('after the end\n')) // nothing counts after the exit
    expect(seen).toEqual([
      { stream: 'stdout', text: 'a\n' },
      { stream: 'stderr', text: 'warn\n' },
      { stream: 'stdout', text: 'b\n' },
      { code: 0, cancelled: false, timedOut: false },
    ])
    expect(await job.done).toEqual({ code: 0, cancelled: false, timedOut: false, stdout: 'a\nb\n', stderr: 'warn\n', truncated: false })
    expect(job.running).toBe(false)
    // A listener added after the end still hears how it ended.
    const late = await new Promise<ProgramExit>((resolve) => job.onExit(resolve))
    expect(late.code).toBe(0)
  })

  test('needs the same "run:<program>" permission as run, and says so at once', () => {
    const { api } = apiFor(sim, ['run:godot'])
    expect(() => api.programs.spawn('git', ['status'])).toThrow(new RegExp(`api\\.programs\\.spawn\\('git'\\) needs "run:git" in the "permissions" list of ${sim}/plugin.json`))
    expect(fake.started).toHaveLength(0)
  })

  test('runs in the open folder or inside it; timeoutMs is checked and capped at 24 hours', async () => {
    const { api } = apiFor(sim)
    useWorkspace().root = '/proj'
    api.programs.spawn('godot', [], { cwd: 'game', input: 'go', timeoutMs: 99 * MAX_SPAWN_TIMEOUT_MS })
    await tick()
    expect(fake.last.request).toMatchObject({ cwd: '/proj/game', input: 'go', timeoutMs: MAX_SPAWN_TIMEOUT_MS })
    expect(() => api.programs.spawn('godot', [], { cwd: '/elsewhere' })).toThrow(/outside the open folder/)
    expect(() => api.programs.spawn('godot', [], { timeoutMs: -1 })).toThrow(/timeoutMs must be a number over 0/)
    expect(() => api.programs.spawn('godot', ['ok', 3 as unknown as string])).toThrow(/args must be a list of strings/)
  })

  test('cancel stops it, and resolves once it has ended', async () => {
    const { api } = apiFor(sim)
    const job = api.programs.spawn('godot')
    await tick()
    let ended = false
    job.onExit(() => (ended = true))
    await job.cancel()
    expect(fake.cancelled).toEqual([fake.last.id])
    expect(ended).toBe(true)
    expect(await job.done).toMatchObject({ code: null, signal: 'SIGTERM', cancelled: true })
    // Again does nothing.
    await job.cancel()
    expect(fake.cancelled).toHaveLength(1)
  })

  test('cancel while it is still starting stops it as soon as it has started', async () => {
    fake.holdStart = true
    const { api } = apiFor(sim)
    const job = api.programs.spawn('godot')
    const cancelling = job.cancel()
    await tick()
    expect(fake.cancelled).toEqual([])
    fake.release()
    await cancelling
    expect(fake.cancelled).toEqual([fake.last.id])
    expect((await job.done).cancelled).toBe(true)
  })

  test('unloading the plugin stops its programs, and its listeners hear nothing more', async () => {
    const handle = apiFor(sim)
    const job = handle.api.programs.spawn('godot')
    await tick()
    const heard: string[] = []
    job.onOutput((chunk) => heard.push(chunk.text))
    job.onExit(() => heard.push('exit'))
    fake.last.emit(out('before'))
    handle.disposeAll()
    expect(fake.cancelled).toEqual([fake.last.id])
    await tick()
    expect(heard).toEqual(['before'])
    expect((await job.done).cancelled).toBe(true)
    expect(() => handle.api.programs.spawn('godot')).toThrow(/unloaded/)
  })

  test('with surviveReload it keeps running across a reload, and the new load attaches to it', async () => {
    const first = apiFor(sim)
    const job = first.api.programs.spawn('godot', ['--server'], { surviveReload: true })
    await tick()
    const oldHeard: string[] = []
    job.onOutput((chunk) => oldHeard.push(chunk.text))
    fake.last.emit(out('one\n'))
    first.disposeAll()
    expect(fake.cancelled).toEqual([])
    fake.last.emit(out('two\n')) // printed while the plugin was reloading

    const second = apiFor(sim)
    expect(second.api.programs.list()).toEqual([
      { id: job.id, program: 'godot', args: ['--server'], pid: job.pid, running: true, surviveReload: true, startedAt: expect.any(Number), exit: null },
    ])
    const again = second.api.programs.attach(job.id)!
    expect(again.recent().map((c) => c.text)).toEqual(['one\n', 'two\n'])
    const newHeard: string[] = []
    again.onOutput((chunk) => newHeard.push(chunk.text))
    fake.last.emit(out('three\n'))
    fake.last.emit(exitWith(0))
    expect(oldHeard).toEqual(['one\n'])
    expect(newHeard).toEqual(['three\n'])
    expect((await again.done).stdout).toBe('one\ntwo\nthree\n')
    // Ended, it's still listed for a while.
    expect(second.api.programs.list()[0]).toMatchObject({ running: false, exit: { code: 0 } })
  })

  test("another plugin can't see or attach to a plugin's programs", async () => {
    const job = apiFor(sim).api.programs.spawn('godot', [], { surviveReload: true })
    const other = apiFor('other').api
    expect(other.programs.list()).toEqual([])
    expect(other.programs.attach(job.id)).toBeNull()
    expect(other.programs.attach(123456)).toBeNull()
  })

  test('turning the plugin off or removing it stops even the programs that survive reloads', async () => {
    const job = apiFor(sim).api.programs.spawn('godot', [], { surviveReload: true })
    await tick()
    programJobs.cancelAll(sim)
    expect((await job.done).cancelled).toBe(true)
  })

  test("a program that couldn't start rejects done, tells onExit why, and says so in the Console", async () => {
    fake.failWith = 'couldn\'t find "godot" (is it installed and on your PATH?)'
    const { api } = apiFor(sim)
    const job = api.programs.spawn('godot')
    const exit = new Promise<ProgramExit>((resolve) => job.onExit(resolve))
    await expect(job.done).rejects.toThrow(/couldn't find "godot"/)
    expect(await exit).toMatchObject({ code: null, cancelled: false, error: expect.stringContaining("couldn't find") })
    expect(job.running).toBe(false)
    expect(usePlugins().log.some((l) => l.plugin === sim && l.level === 'warn' && l.text.includes("couldn't find"))).toBe(true)
  })

  test('recent() keeps about the last 256 KB, and done the last 10 MB unless keepOutput is off', async () => {
    const { api } = apiFor(sim)
    const job = api.programs.spawn('godot')
    const quiet = api.programs.spawn('godot', [], { keepOutput: false })
    await tick()
    const [loud, silent] = fake.started.slice(-2)
    const block = 'x'.repeat(1024 * 1024)
    for (let i = 0; i < 11; i++) loud!.emit(out(block))
    loud!.emit(out('END'))
    loud!.emit(exitWith(0))
    const recent = job.recent().map((c) => c.text).join('')
    expect(recent.length).toBe(RECENT_OUTPUT)
    expect(recent.endsWith('END')).toBe(true)
    const result = await job.done
    expect(result.stdout.length).toBe(KEEP_OUTPUT)
    expect(result.stdout.endsWith('END')).toBe(true)
    expect(result.truncated).toBe(true)

    silent!.emit(out('lots'))
    silent!.emit(exitWith(0))
    expect(await quiet.done).toMatchObject({ stdout: '', stderr: '', truncated: false })
    expect(quiet.recent().map((c) => c.text)).toEqual(['lots'])
  })

  test('recent() stays in order after dropping thousands of small pieces', async () => {
    const job = apiFor(sim).api.programs.spawn('godot')
    await tick()
    const pieces = 6000
    for (let i = 0; i < pieces; i++) fake.last.emit(out(`${String(i).padStart(5, '0')}${'.'.repeat(95)}`))
    const recent = job.recent()
    expect(recent.reduce((n, c) => n + c.text.length, 0)).toBe(RECENT_OUTPUT)
    expect(recent.at(-1)!.text.startsWith(String(pieces - 1).padStart(5, '0'))).toBe(true)
    const numbers = recent.slice(1).map((c) => Number(c.text.slice(0, 5)))
    expect(numbers).toEqual(numbers.map((_, i) => numbers[0]! + i))
  })

  test('a listener that throws is logged and the others still hear', async () => {
    const { api } = apiFor(sim)
    const job = api.programs.spawn('godot')
    await tick()
    const heard: string[] = []
    job.onOutput(() => {
      throw new Error('boom')
    })
    job.onOutput((chunk) => heard.push(chunk.text))
    fake.last.emit(out('hi'))
    expect(heard).toEqual(['hi'])
    expect(usePlugins().log.some((l) => l.plugin === sim && l.level === 'error' && l.text.includes('boom'))).toBe(true)
  })
})

describe('ended programs', () => {
  test('stay listed for 10 minutes, and at most 20 a plugin', async () => {
    let now = 1_000
    const jobs = new ProgramJobs(() => now)
    const host: SpawnHost = {
      plugin: 'sim',
      runner: fake.runner,
      checkProgram: () => {},
      folder: (path) => path,
      register: (make) => make(),
      guard: (_what, fn) => (...args) => void fn(...args),
      warn: () => {},
      gone: () => false,
    }
    const api = createSpawnApi(host, jobs)
    for (let i = 0; i < MAX_ENDED + 5; i++) api.spawn('godot')
    await tick()
    for (const program of fake.started) program.emit(exitWith(0))
    expect(api.list()).toHaveLength(MAX_ENDED)
    const running = api.spawn('godot')
    now += KEEP_ENDED_MS + 1
    expect(api.list().map((j) => j.id)).toEqual([running.id])
  })
})

describe('reading what Rust sends', () => {
  /** A batch as programs.rs builds it: [stream, length (u32 LE), bytes]... */
  function batch(...runs: [number, Uint8Array][]) {
    const size = runs.reduce((n, [, bytes]) => n + 5 + bytes.length, 0)
    const buffer = new ArrayBuffer(size)
    const view = new DataView(buffer)
    let at = 0
    for (const [stream, bytes] of runs) {
      view.setUint8(at, stream)
      view.setUint32(at + 1, bytes.length, true)
      new Uint8Array(buffer, at + 5, bytes.length).set(bytes)
      at += 5 + bytes.length
    }
    return buffer
  }
  const utf8 = (text: string) => new TextEncoder().encode(text)
  const exit: SpawnExit = { code: 0, signal: null, cancelled: false, timedOut: false }

  test('runs come out in order, by stream', () => {
    const runs = readRuns(batch([1, utf8('out')], [2, utf8('err')], [1, utf8('more')]))
    expect(runs.map((r) => [r.stream, new TextDecoder().decode(r.bytes)])).toEqual([
      ['stdout', 'out'],
      ['stderr', 'err'],
      ['stdout', 'more'],
    ])
  })

  test('a character split between two batches comes out whole, and the exit comes last', () => {
    const events: SpawnEvent[] = []
    const receive = spawnDecoder((e) => events.push(e))
    const bytes = utf8('é🙂')
    receive(batch([1, bytes.slice(0, 1)])) // half of é
    receive(batch([1, bytes.slice(1, 4)], [2, utf8('!')])) // the rest of é, half of 🙂
    receive(batch([1, bytes.slice(4)]))
    receive(batch([1, bytes.slice(0, 1)])) // cut off by the end
    receive(exit)
    expect(events).toEqual([
      { type: 'output', stream: 'stdout', text: 'é' },
      { type: 'output', stream: 'stderr', text: '!' },
      { type: 'output', stream: 'stdout', text: '🙂' },
      { type: 'output', stream: 'stdout', text: '�' },
      { type: 'exit', ...exit },
    ])
  })
})

describe('open input and bytes (since 3.4.0)', () => {
  const open = () => apiFor(sim, ['run:node']).api.programs

  test('what is written reaches the program in order, even before it has started and with several calls at once', async () => {
    fake.holdStart = true
    const job = open().spawn('node', ['server.js'], { stdin: 'open' })
    const first = job.write('one')
    const second = job.write(new Uint8Array([2, 2]))
    const third = job.write('three')
    await tick()
    expect(fake.written).toHaveLength(0) // not started: nothing is sent yet
    fake.release()
    await Promise.all([first, second, third])
    expect(fake.written.map((w) => (typeof w.data === 'string' ? w.data : Array.from(w.data)))).toEqual([Array.from(new TextEncoder().encode('one')), [2, 2], Array.from(new TextEncoder().encode('three'))])
    expect(fake.written.every((w) => w.id === fake.last.id)).toBe(true)
    expect(fake.last.request).toMatchObject({ stdin: 'open' })
  })

  test('a message bigger than one piece goes in pieces, one after the other', async () => {
    const job = open().spawn('node', [], { stdin: 'open' })
    const big = new Uint8Array(WRITE_PIECE * 2 + 10).fill(7)
    await job.write(big)
    expect(fake.written.map((w) => (w.data as Uint8Array).length)).toEqual([WRITE_PIECE, WRITE_PIECE, 10])
  })

  test('closeStdin comes after the writes before it, and writing to an ended program fails', async () => {
    const job = open().spawn('node', [], { stdin: 'open' })
    const w = job.write('last')
    const c = job.closeStdin()
    await Promise.all([w, c])
    expect(fake.written).toHaveLength(1)
    expect(fake.closed).toEqual([fake.last.id])
    fake.last.emit(exitWith(0))
    await expect(job.write('late')).rejects.toThrow(/has ended/)
  })

  test('a write rejects when the program could not start, or stopped reading', async () => {
    fake.failWith = 'no such program'
    const failed = open().spawn('node', [], { stdin: 'open' })
    await expect(failed.write('x')).rejects.toThrow(/no such program/)
    fake.failWith = null
    fake.writeFails = 'the program stopped reading its input'
    const job = open().spawn('node', [], { stdin: 'open' })
    await expect(job.write('x')).rejects.toThrow(/stopped reading/)
    fake.writeFails = null
    await job.write('works again') // one failed write doesn't block the ones after it
  })

  test('bytes mode hands output over untouched and keeps nothing', async () => {
    const job = open().spawn('node', [], { bytes: true })
    const seen: ProgramOutput[] = []
    job.onOutput((c) => seen.push(c))
    await tick()
    fake.last.emit({ type: 'output', stream: 'stdout', text: '', bytes: new Uint8Array([0xe2, 0x82]) }) // half of a euro sign: not decoded here
    fake.last.emit({ type: 'output', stream: 'stderr', text: '', bytes: new Uint8Array([0x41]) })
    fake.last.emit(exitWith(0))
    expect(seen.map((c) => [c.stream, c.text, Array.from(c.bytes!)])).toEqual([['stdout', '', [0xe2, 0x82]], ['stderr', '', [0x41]]])
    expect(job.recent()).toEqual([])
    expect(await job.done).toMatchObject({ stdout: '', stderr: '' })
  })

  test('the decoder gives the bytes as they came in bytes mode, and decoded text otherwise', () => {
    // One stdout run (stream 1, length 2) holding the first half of a euro sign.
    const batch = () => new Uint8Array([1, 2, 0, 0, 0, 0xe2, 0x82]).buffer
    const asBytes: SpawnEvent[] = []
    spawnDecoder((e) => asBytes.push(e), { bytes: true })(batch())
    expect(asBytes).toEqual([{ type: 'output', stream: 'stdout', text: '', bytes: new Uint8Array([0xe2, 0x82]) }])
    const asText: SpawnEvent[] = []
    spawnDecoder((e) => asText.push(e))(batch())
    expect(asText).toEqual([]) // the half character is held back until its other half comes
  })

  test('the options are checked', () => {
    const programs = open()
    expect(() => programs.spawn('node', [], { stdin: 'open', input: 'x' })).toThrow(/can't both be given/)
    expect(() => programs.spawn('node', [], { stdin: 'open', surviveReload: true })).toThrow(/can't surviveReload/)
    expect(() => programs.spawn('node', [], { stdin: 'shut' as 'open' })).toThrow(/stdin can only be 'open'/)
    expect(() => programs.spawn('node', [], { bundledNode: true })).not.toThrow()
    const { api } = apiFor(sim, ['run:godot'])
    expect(() => api.programs.spawn('godot', [], { bundledNode: true })).toThrow(/bundledNode only runs 'node'/)
  })

  test('the bundled-Node and bytes choices reach the runner as asked', async () => {
    open().spawn('node', ['lsp.js'], { stdin: 'open', bundledNode: true, bytes: true })
    await tick()
    expect(fake.last.request).toMatchObject({ program: 'node', stdin: 'open', bundledNode: true, bytes: true })
  })
})
