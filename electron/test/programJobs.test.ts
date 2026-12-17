// Ports of the tests for streaming programs in src-tauri/src/programs.rs, and of the login-shell PATH ones.
import { expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
// @ts-expect-error plain CommonJS
import { createProgramJobs, Batch, parseStat, parsePs, adopt, signalName, snapshot, marked, GRACE_MS, STDOUT, STDERR, FLUSH_SIZE, FLUSH_EVERY_MS, MIN_GAP_MS } from '../src/programJobs.cjs'
// @ts-expect-error plain CommonJS
import { loginShellPath, mergePaths } from '../src/hostEnv.cjs'

const linux = process.platform === 'linux'
const unix = process.platform !== 'win32'

/** A batch's runs as [stream, text], the way the page reads them. */
function runs(bytes: Buffer) {
  const out: [number, string][] = []
  for (let at = 0; at + 5 <= bytes.length; ) {
    const length = bytes.readUInt32LE(at + 1)
    out.push([bytes[at], bytes.subarray(at + 5, at + 5 + length).toString()])
    at += 5 + length
  }
  return out
}

test('a batch joins runs from the same stream and keeps the order', () => {
  const b = new Batch()
  const t = 1000
  b.push(STDOUT, Buffer.from('ab'), t); b.push(STDOUT, Buffer.from('cd'), t); b.push(STDERR, Buffer.from('x'), t); b.push(STDOUT, Buffer.from('e'), t)
  expect(runs(b.take())).toEqual([[STDOUT, 'abcd'], [STDERR, 'x'], [STDOUT, 'e']])
  expect(b.isEmpty()).toBe(true)
  expect(b.due(null)).toBeNull()
})

test('a batch waits a little unless it is big, but never comes too soon after the last', () => {
  const t = 1000
  const small = new Batch(); small.push(STDOUT, Buffer.from('line\n'), t)
  expect(small.due(null)).toBe(t + FLUSH_EVERY_MS)
  const big = new Batch(); big.push(STDOUT, Buffer.alloc(FLUSH_SIZE, 120), t)
  expect(big.due(null)).toBe(t)
  expect(big.due(t)).toBe(t + MIN_GAP_MS)
})

test('signals have names', () => {
  expect(signalName(15)).toBe('SIGTERM')
  expect(signalName(9)).toBe('SIGKILL')
  expect(signalName(77)).toBe('signal 77')
})

const proc = (pid: number, ppid: number, pgid: number, sid: number) => ({ pid, ppid, pgid, sid, start: `t${pid}`, zombie: false })

test('a job takes in children, grandchildren and its sessions, but nothing else', () => {
  const own = { pid: 50, pgid: 50, sid: 40 }
  const now = [proc(1, 0, 1, 1), proc(40, 1, 40, 40), proc(50, 40, 50, 40), proc(51, 50, 50, 40), proc(100, 50, 100, 100), proc(101, 100, 100, 100),
    proc(102, 101, 102, 102), proc(103, 1, 100, 100), proc(105, 102, 102, 102), proc(104, 1, 104, 104)]
  const known = new Map([[100, proc(100, 50, 100, 100)]])
  adopt(known, now, own)
  expect([...known.keys()].sort((a, b) => a - b)).toEqual([100, 101, 102, 103, 105])
  // 102 is still known after its parent ends; 101's pid now belongs to a newer process, which isn't the job's.
  const later = [proc(1, 0, 1, 1), proc(50, 40, 50, 40), { ...proc(101, 50, 50, 40), start: 'later' }, proc(102, 1, 102, 102)]
  adopt(known, later, own)
  expect([...known.keys()]).toEqual([102])
})

test('stat lines are read from the last parenthesis', () => {
  const line = '1234 (we) ird (name)) Z 1 1230 1229 0 -1 4194560 104 0 0 0 0 0 0 0 20 0 1 0 98765 4 5'
  expect(parseStat(1234, line)).toEqual({ pid: 1234, ppid: 1, pgid: 1230, sid: 1229, start: '98765', zombie: true })
  expect(parseStat(1, '1 (short) S 0')).toBeNull()
})

test('ps lines keep the whole start time', () => {
  const procs = parsePs('  412     1   412 Ss   Sat Dec 12 14:53:40 2026\n  413   412   412 Z+   Sat Dec 12 14:53:41 2026\nnonsense\n')
  expect(procs).toHaveLength(2)
  expect(procs[0]).toEqual({ pid: 412, ppid: 1, pgid: 412, sid: 0, start: 'Sat Dec 12 14:53:40 2026', zombie: false })
  expect(procs[1].zombie).toBe(true)
})

test('login path goes first without repeats', () => {
  expect(mergePaths('/opt/homebrew/bin:/usr/bin', '/usr/bin:/bin:')).toBe('/opt/homebrew/bin:/usr/bin:/bin')
})

test.skipIf(!unix)('a login shell says its path', async () => {
  for (const shell of ['/bin/sh', '/bin/zsh', '/usr/bin/zsh', '/usr/bin/fish']) {
    if (!fs.existsSync(shell)) continue
    const path = await loginShellPath(shell)
    expect(path, shell).not.toBeNull()
    expect(path!.split(':').some((p: string) => p === '/usr/bin' || p === '/bin'), `${shell}: ${path}`).toBe(true)
    expect(path).not.toContain('__TINKR_PATH__')
  }
  expect(await loginShellPath('/no/such/shell')).toBeNull()
})

// --- live jobs ---
const tmp = os.tmpdir()
function start(line: string, timeoutMs: number | null = null) {
  const messages: any[] = []
  const jobs = createProgramJobs({ send: (_c: number, _i: number, m: any) => messages.push(m) })
  const [program, flag] = unix ? ['sh', '-c'] : ['cmd', '/C']
  const started = jobs.spawn({ program, args: [flag, line], cwd: tmp, timeoutMs, channel: 1 })
  return { jobs, messages, started }
}
async function until(cond: () => boolean, ms = 20000) {
  const end = Date.now() + ms
  while (!cond() && Date.now() < end) await Bun.sleep(20)
  if (!cond()) throw new Error('timed out waiting')
}
const exitOf = async (messages: any[]) => { await until(() => messages.some((m) => !Buffer.isBuffer(m))); await Bun.sleep(300); return messages[messages.length - 1] }
const text = (messages: any[], stream: number) => messages.filter(Buffer.isBuffer).flatMap(runs).filter(([s]) => s === stream).map(([, t]) => t).join('')

test('a spawned program streams its output, then its exit', async () => {
  const { messages, started } = start('echo out&& echo err 1>&2&& exit 3')
  await started
  const exit = await exitOf(messages)
  expect([text(messages, STDOUT).trim(), text(messages, STDERR).trim()]).toEqual(['out', 'err'])
  expect(exit).toEqual({ code: 3, signal: null, cancelled: false, timedOut: false })
  expect(messages.filter((m) => !Buffer.isBuffer(m))).toHaveLength(1) // the exit is the only one, and the last
})

test('a spawned program that cannot start is refused with the same messages', async () => {
  const jobs = createProgramJobs({ send: () => {} })
  await expect(jobs.spawn({ program: '/bin/sh', args: [], channel: 1 })).rejects.toContain("isn't a program name")
  await expect(jobs.spawn({ program: 'tinkr-no-such-program', args: [], channel: 1 })).rejects.toContain("couldn't find")
  await expect(jobs.spawn({ program: 'sh', args: [], cwd: tmp + '/tinkr-no-such-folder', channel: 1 })).rejects.toContain("isn't a folder")
})

test('input reaches a spawned program', async () => {
  const messages: any[] = []
  const jobs = createProgramJobs({ send: (_c: number, _i: number, m: any) => messages.push(m) })
  await jobs.spawn({ program: 'sort', args: [], input: 'hello\n', channel: 1 })
  await exitOf(messages)
  expect(text(messages, STDOUT).trim()).toBe('hello')
})

test('a spawned program is stopped when its time is up', async () => {
  const started = Date.now()
  const { messages } = start(unix ? 'sleep 30' : 'ping -n 30 127.0.0.1', 300)
  const exit = await exitOf(messages)
  expect(exit.timedOut && exit.cancelled).toBe(true)
  expect(Date.now() - started).toBeLessThan(10000)
})

const running = (pid: number, start: string) => {
  try { const p = parseStat(pid, fs.readFileSync(`/proc/${pid}/stat`, 'latin1')); return !!p && p.start === start && !p.zombie } catch { return false }
}
async function printedPid(messages: any[]) {
  await until(() => text(messages, STDOUT).includes('\n'))
  const pid = Number(text(messages, STDOUT).split('\n')[0].trim())
  return { pid, start: parseStat(pid, fs.readFileSync(`/proc/${pid}/stat`, 'latin1'))!.start }
}

test.skipIf(!linux)('cancel stops a grandchild that started its own session', async () => {
  const { jobs, messages, started } = start('setsid sleep 300 & echo $!; wait')
  const { id, pid: jobPid } = await started
  const { pid, start: since } = await printedPid(messages)
  expect(running(pid, since)).toBe(true)
  const stat = parseStat(pid, fs.readFileSync(`/proc/${pid}/stat`, 'latin1'))!
  expect(stat.sid).toBe(pid)
  expect(stat.pgid).not.toBe(jobPid)
  await until(() => jobs.job(id).known.has(pid), 3000) // the tracker takes it in within a look or two
  const t = Date.now()
  await jobs.cancel(id)
  const exit = await exitOf(messages)
  expect(exit.cancelled).toBe(true)
  expect(running(pid, since)).toBe(false)
  expect(Date.now() - t).toBeLessThan(GRACE_MS)
})

test.skipIf(!linux)('cancel stops a grandchild that was handed to pid 1', async () => {
  const { jobs, messages, started } = start(`setsid -f sh -c 'echo $$; exec sleep 300'; exec sleep 300`)
  const { id, pid: jobPid } = await started
  const { pid, start: since } = await printedPid(messages)
  const stat = parseStat(pid, fs.readFileSync(`/proc/${pid}/stat`, 'latin1'))!
  expect(stat.ppid).not.toBe(jobPid)
  expect(stat.sid).toBe(pid)
  const job = jobs.job(id)
  for (const k of [...job.known.keys()]) if (k !== jobPid) job.known.delete(k) // as if the tracker never looked in time
  expect(marked(job.mark, snapshot()).some((p: any) => p.pid === pid)).toBe(true)
  await jobs.cancel(id)
  expect((await exitOf(messages)).cancelled).toBe(true)
  await until(() => !running(pid, since), 2000)
})

test.skipIf(!linux)('cancel kills what ignores SIGTERM after the grace period', async () => {
  const { jobs, messages, started } = start(`trap '' TERM; echo $$; while :; do sleep 0.05; done`)
  const { id } = await started
  const { pid, start: since } = await printedPid(messages)
  const t = Date.now()
  const jobs2 = jobs
  await Promise.race([jobs2.cancel(id), Bun.sleep(10000)])
  const exit = await exitOf(messages)
  expect(exit.signal).toBe('SIGKILL')
  expect(running(pid, since)).toBe(false)
  expect(Date.now() - t).toBeGreaterThanOrEqual(GRACE_MS - 100)
})

// --- open input and the bundled Node (since 3.4.0): what a language server needs ---
// In these tests Tinkr's "own Node" is whatever runs the tests: it also runs a script given as its argument.
const echoScript = (() => {
  const file = `${tmp}/tinkr-echo-${process.pid}.cjs`
  fs.writeFileSync(file, `process.stdin.on('data', (d) => process.stdout.write(Buffer.from(d.toString('latin1').toUpperCase(), 'latin1'))); process.stdin.on('end', () => { process.stderr.write('input closed'); process.exit(0) })`)
  return file
})()

function startEcho(extra: Record<string, unknown> = {}) {
  const messages: any[] = []
  const jobs = createProgramJobs({ send: (_c: number, _i: number, m: any) => messages.push(m) })
  const started = jobs.spawn({ program: 'node', args: [echoScript], cwd: tmp, bundledNode: true, stdin: 'open', channel: 1, ...extra })
  return { jobs, messages, started }
}

test('bytes written to an open input come back, and closing the input ends the program', async () => {
  const { jobs, messages, started } = startEcho()
  const { id } = await started
  await jobs.write(id, 'hello ')
  await jobs.write(id, new Uint8Array([0x77, 0x6f, 0x72, 0x6c, 0x64])) // "world", as bytes
  await until(() => text(messages, STDOUT).length >= 11)
  expect(text(messages, STDOUT)).toBe('HELLO WORLD')
  jobs.closeStdin(id)
  const exit = await exitOf(messages)
  expect(exit.code).toBe(0)
  expect(text(messages, STDERR)).toBe('input closed')
})

test('a write waits until the bytes are handed over, so a big message is not lost', async () => {
  const { jobs, messages, started } = startEcho()
  const { id } = await started
  const big = Buffer.alloc(3 * 1024 * 1024, 0x61) // far more than a pipe holds
  await jobs.write(id, big)
  await until(() => text(messages, STDOUT).length >= big.length, 30000)
  expect(text(messages, STDOUT).length).toBe(big.length)
  jobs.closeStdin(id)
  await exitOf(messages)
})

test('writing to a program without open input, or too much at once, is refused', async () => {
  const jobs = createProgramJobs({ send: () => {} })
  await expect(jobs.write(999, 'x')).rejects.toContain('no open input')
  const { jobs: j2, messages, started } = startEcho()
  const { id } = await started
  await expect(j2.write(id, Buffer.alloc(8 * 1024 * 1024 + 1))).rejects.toContain('smaller pieces')
  await expect(j2.write(id, 42 as any)).rejects.toContain('bytes or text')
  j2.closeStdin(id)
  await exitOf(messages)
  await expect(j2.write(id, 'late')).rejects.toContain('no open input')
})

test('open input and input cannot both be given, and bundledNode only runs node', async () => {
  const jobs = createProgramJobs({ send: () => {} })
  await expect(jobs.spawn({ program: 'node', args: [], stdin: 'open', input: 'x', channel: 1 })).rejects.toContain("can't both be given")
  await expect(jobs.spawn({ program: 'sh', args: [], bundledNode: true, channel: 1 })).rejects.toContain('only runs "node"')
  await expect(jobs.spawn({ program: 'node', args: [], stdin: 'shut', channel: 1 })).rejects.toContain('stdin must be "open"')
})

test('the bundled Node does not inherit Electron or Node options from Tinkr', async () => {
  const messages: any[] = []
  const base = { ...process.env, ELECTRON_RUN_AS_NODE: undefined, ELECTRON_FOO: 'x', NODE_OPTIONS: '--max-old-space-size=1', PATH: process.env.PATH }
  const jobs = createProgramJobs({ send: (_c: number, _i: number, m: any) => messages.push(m), base: base as any })
  const probe = `${tmp}/tinkr-env-${process.pid}.cjs`
  fs.writeFileSync(probe, `console.log(JSON.stringify([process.env.ELECTRON_FOO ?? null, process.env.NODE_OPTIONS ?? null, process.env.ELECTRON_RUN_AS_NODE ?? null]))`)
  await jobs.spawn({ program: 'node', args: [probe], cwd: tmp, bundledNode: true, channel: 1 })
  await exitOf(messages)
  expect(JSON.parse(text(messages, STDOUT))).toEqual([null, null, '1'])
})
