// Programs a plugin starts in the background and follows (`api.programs.spawn`; port of the "Streaming programs" part of
// src-tauri/src/programs.rs): output arrives in batches while the program runs, then how it ended, and the program can be stopped
// together with everything it started.
//
// Stopping the whole tree is the hard part. A program can start others that leave its process group and session (`setsid`) and whose
// parent then ends, so the system hands them to PID 1: neither killing the group nor walking the children at the end finds them.
//   - Linux and macOS: the program starts in a session of its own (`detached`), and while it runs a tracker looks at the process list
//     every half second and remembers each process that is its child, grandchild... or in its session or groups, with the time it
//     started (to tell it from a later process given the same pid). On Linux every process also inherits JOB_VAR, so stopping finds
//     the ones the tracker missed by reading /proc/<pid>/environ. Stopping sends SIGTERM to all of them and their groups, waits up
//     to the grace, then sends SIGKILL to what is left.
//   - Windows: the program goes in a Job Object that everything it starts joins; closing it ends them at once.
const { spawn, execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const { childEnv } = require('./hostEnv.cjs')
const { isProgramName } = require('./programs.cjs')

const MAX_SPAWN_TIMEOUT_MS = 24 * 60 * 60 * 1000
const GRACE_MS = 2000
const TRACK_EVERY_MS = 500
// A batch goes once its oldest byte has waited FLUSH_EVERY, or sooner once it holds FLUSH_SIZE, but never less than MIN_GAP after the
// last one. While a batch holds MAX_BATCH the streams are paused, so the program's pipe fills and it is slowed rather than dropped.
const FLUSH_EVERY_MS = 50
const FLUSH_SIZE = 64 * 1024
const MIN_GAP_MS = 20
const MAX_BATCH = 256 * 1024
/** The most one `write` takes; a caller sends a bigger message in pieces (each waits for the one before). */
const MAX_WRITE = 8 * 1024 * 1024
const STDOUT = 1
const STDERR = 2
const JOB_VAR = 'TINKR_PROGRAM_JOB'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Output waiting to be sent: runs of [stream, length (u32 little-endian), bytes]. Output from the stream of the run before it makes that run longer. */
class Batch {
  constructor() { this.take() }
  push(stream, data, now) {
    const last = this.runs[this.runs.length - 1]
    if (last && last.stream === stream) { last.chunks.push(data); last.length += data.length }
    else this.runs.push({ stream, chunks: [data], length: data.length })
    this.size += (last && last.stream === stream ? 0 : 5) + data.length
    if (this.since === null) this.since = now
  }
  /** When the batch should be sent, given when the last one was; null if it is empty. */
  due(lastSent) {
    if (this.since === null) return null
    const due = this.size >= FLUSH_SIZE ? this.since : this.since + FLUSH_EVERY_MS
    return lastSent === null ? due : Math.max(due, lastSent + MIN_GAP_MS)
  }
  len() { return this.size }
  isEmpty() { return this.size === 0 }
  /** Hands over what is waiting (a Buffer) and starts again empty. */
  take() {
    const parts = []
    for (const run of this.runs ?? []) {
      const head = Buffer.alloc(5); head[0] = run.stream; head.writeUInt32LE(run.length, 1)
      parts.push(head, ...run.chunks)
    }
    this.runs = []; this.size = 0; this.since = null
    return Buffer.concat(parts)
  }
}

// --- Linux and macOS: finding a job's processes -----------------------------------------

/** One /proc/<pid>/stat line: "pid (name) state ppid pgrp session ... starttime ...". The name can hold spaces and ")", so fields are counted from the last ")". */
function parseStat(pid, stat) {
  const close = stat.lastIndexOf(')')
  if (close < 0) return null
  const f = stat.slice(close + 1).trim().split(/\s+/)
  // f[0] is field 3 of `man 5 proc` (state), so field n is f[n - 3].
  const ppid = Number(f[1]), pgid = Number(f[2]), sid = Number(f[3])
  if (f.length < 20 || [ppid, pgid, sid].some((n) => !Number.isInteger(n))) return null
  return { pid, ppid, pgid, sid, start: f[19], zombie: f[0] === 'Z' }
}

/** `ps -A -o pid=,ppid=,pgid=,stat=,lstart=` lines: the start time is the rest of the line. macOS does not say the session (0). */
function parsePs(text) {
  const out = []
  for (const line of text.split('\n')) {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 5) continue
    const [pid, ppid, pgid] = parts.slice(0, 3).map(Number)
    if (![pid, ppid, pgid].every(Number.isInteger)) continue
    out.push({ pid, ppid, pgid, sid: 0, start: parts.slice(4).join(' '), zombie: parts[3].startsWith('Z') })
  }
  return out
}

function snapshot() {
  if (process.platform === 'linux') {
    let names
    try { names = fs.readdirSync('/proc') } catch { return [] }
    const out = []
    for (const n of names) {
      if (!/^\d+$/.test(n)) continue
      try { const p = parseStat(Number(n), fs.readFileSync(`/proc/${n}/stat`, 'latin1')); if (p) out.push(p) } catch { /* ended meanwhile */ }
    }
    return out
  }
  if (process.platform === 'darwin') {
    try { return parsePs(execFileSync('/bin/ps', ['-A', '-o', 'pid=,ppid=,pgid=,stat=,lstart='], { env: { ...process.env, LC_ALL: 'C' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) } catch { return [] }
  }
  return []
}

/** The processes of `now` that inherited the job's mark, read from /proc/<pid>/environ. macOS cannot read another process's variables. */
function marked(mark, now) {
  if (process.platform !== 'linux') return []
  const wanted = `${JOB_VAR}=${mark}`
  return now.filter((p) => !p.zombie).filter((p) => {
    try { return fs.readFileSync(`/proc/${p.pid}/environ`, 'latin1').split('\0').includes(wanted) } catch { return false }
  })
}

/** Tinkr's own ids, which a job must never be taken to include. */
function ownIds(now = snapshot()) {
  const me = now.find((p) => p.pid === process.pid)
  return { pid: process.pid, pgid: me?.pgid ?? 0, sid: me?.sid ?? 0 }
}

/**
 * Brings `known` (a Map by pid) up to date with `now`, a fresh look at every process: forget the ended ones (their pid is gone, or
 * belongs to a process that started at another time), then add each process that is a child of a known one or in the same group or
 * session as one, again and again until nothing new turns up. Never Tinkr itself, PID 1, or Tinkr's own group or session.
 */
function adopt(known, now, own) {
  const byPid = new Map(now.map((p) => [p.pid, p]))
  for (const [pid, p] of [...known]) { const q = byPid.get(pid); if (!q || q.start !== p.start) known.delete(pid); else known.set(pid, { ...q }) }
  for (;;) {
    const groups = new Set([...known.values()].map((p) => p.pgid).filter((g) => g > 1 && g !== own.pgid))
    const sessions = new Set([...known.values()].map((p) => p.sid).filter((s) => s > 1 && s !== own.sid))
    const found = now.filter((p) => p.pid > 1 && p.pid !== own.pid && !known.has(p.pid) && (known.has(p.ppid) || groups.has(p.pgid) || sessions.has(p.sid)))
    if (!found.length) break
    for (const p of found) known.set(p.pid, p)
  }
}

const SIGNALS = { 1: 'SIGHUP', 2: 'SIGINT', 3: 'SIGQUIT', 4: 'SIGILL', 6: 'SIGABRT', 7: 'SIGBUS', 8: 'SIGFPE', 9: 'SIGKILL', 11: 'SIGSEGV', 13: 'SIGPIPE', 14: 'SIGALRM', 15: 'SIGTERM' }
const signalName = (n) => SIGNALS[n] ?? `signal ${n}`

function sendSignal(target, signal) { try { process.kill(target, signal) } catch { /* already gone */ } }

// --- the jobs ---------------------------------------------------------------------------

/**
 * `send(channelId, index, message)` delivers to the page's Channel (a Buffer of output, or the exit object). `group`, on Windows only,
 * is `{ create(pid) -> { close(), letGo() } | null }` (jobWin32.cjs).
 */
function createProgramJobs({ send, group = null, base = process.env }) {
  const jobs = new Map()
  let nextId = 1

  function refresh(job, byMark) {
    const now = snapshot()
    const own = ownIds(now)
    if (byMark) for (const p of marked(job.mark, now)) if (p.pid > 1 && p.pid !== own.pid && !job.known.has(p.pid)) job.known.set(p.pid, p)
    adopt(job.known, now, own)
    return [...job.known.values()].filter((p) => !p.zombie)
  }

  function signalAll(job, procs, signal, own) {
    const groups = new Set()
    // The job's own group (its id is the first process's pid), only while that pid cannot belong to anything else.
    if (!job.reaped && job.pid > 1 && job.pid !== own.pgid) groups.add(job.pid)
    for (const p of procs) {
      if (p.pid > 1 && p.pid !== own.pid) sendSignal(p.pid, signal)
      if (p.pgid > 1 && p.pgid !== own.pgid) groups.add(p.pgid)
    }
    for (const g of groups) sendSignal(-g, signal) // a negative pid means "every process in that group"
  }

  async function stopTree(job, grace) {
    if (process.platform === 'win32') {
      const g = job.group; job.group = null
      if (g) { g.close(); return }
      try { execFileSync('taskkill', ['/T', '/F', '/PID', String(job.pid)], { stdio: 'ignore', windowsHide: true }) } catch { /* already gone */ }
      return
    }
    const own = ownIds()
    signalAll(job, refresh(job, true), 'SIGTERM', own)
    const deadline = Date.now() + grace
    for (;;) {
      if (Date.now() >= deadline || (job.reaped && refresh(job, false).length === 0)) break
      await sleep(100)
    }
    for (let i = 0; i < 3; i++) {
      const left = refresh(job, true)
      if (left.length === 0 && job.reaped) break
      signalAll(job, left, 'SIGKILL', own)
      await sleep(50)
    }
  }

  async function cancel(job, grace) { job.cancelled = true; await stopTree(job, grace) }

  /**
   * Starts the program and resolves with { id, pid } once it is running; rejects with a message if it could not start.
   * @param {Partial<import('../../shared/host').SpawnRequest> & { program: string, channel: number }} request
   */
  async function spawnJob({ program, args = [], cwd, input = null, stdin = null, bundledNode = false, timeoutMs = null, env = {}, channel }) {
    if (!isProgramName(program)) throw `"${program}" isn't a program name (use a bare name such as "gh", not a path)`
    if (bundledNode && program !== 'node') throw 'bundledNode only runs "node"'
    if (stdin !== null && stdin !== 'open') throw `stdin must be "open", not ${JSON.stringify(stdin)}`
    if (stdin === 'open' && input != null) throw 'stdin "open" and input can\'t both be given'
    const dir = cwd || os.homedir()
    if (!(fs.existsSync(dir) && fs.statSync(dir).isDirectory())) throw `${dir} isn't a folder`
    const id = nextId++
    // Unique to this job, even across restarts that reuse Tinkr's pid.
    const mark = `${process.pid}.${process.hrtime.bigint()}.${id}`
    const unix = process.platform !== 'win32'
    // The Node inside Tinkr is Electron itself run as Node; what Electron and Node would read from Tinkr's own environment stays out of it.
    const env0 = childEnv({ ...env, [JOB_VAR]: mark }, base)
    if (bundledNode) {
      for (const name of Object.keys(env0)) if (name.startsWith('ELECTRON_') || name === 'NODE_OPTIONS') delete env0[name]
      env0.ELECTRON_RUN_AS_NODE = '1'
    }
    const child = spawn(bundledNode ? process.execPath : program, args, { cwd: dir, env: env0, stdio: [input != null || stdin === 'open' ? 'pipe' : 'ignore', 'pipe', 'pipe'], detached: unix, windowsHide: true })
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve)
      child.once('error', (e) => reject(e.code === 'ENOENT' ? `couldn't find "${program}" (is it installed and on your PATH?)` : `couldn't start ${program}: ${e.message}`))
    })
    child.on('error', () => {})
    if (input != null || stdin === 'open') child.stdin.on('error', () => {}) // a write error just means the program stopped reading
    if (input != null) child.stdin.end(input)
    const job = {
      id, pid: child.pid, mark, cancelled: false, timedOut: false, reaped: false, known: new Map(), group: null, index: 0, done: false,
      // Kept only while the page can still write to it (`write`, `closeStdin`).
      stdin: stdin === 'open' ? child.stdin : null,
      send(message) { if (!this.done) send(channel, this.index++, message) },
    }
    // Seen now, before anything can collect it, so its pid is certainly still its own.
    if (unix) { for (const p of snapshot()) if (p.pid === job.pid) job.known.set(p.pid, p) }
    else if (group) job.group = group.create(job.pid)
    jobs.set(id, job)

    // Output: batched, with backpressure.
    const batch = new Batch()
    let lastSent = null, timer = null, open = 2, paused = false, dropping = false
    const pipes = [[child.stdout, STDOUT], [child.stderr, STDERR]]
    const flush = () => {
      timer = null
      if (batch.isEmpty()) return
      job.send(batch.take())
      lastSent = Date.now()
      if (paused) { paused = false; for (const [p] of pipes) p.resume() }
      schedule()
    }
    const schedule = () => {
      if (timer !== null) return
      const due = batch.due(lastSent)
      if (due !== null) timer = setTimeout(flush, Math.max(0, due - Date.now()))
    }
    let allForwarded
    const forwarded = new Promise((r) => { allForwarded = r })
    for (const [pipe, stream] of pipes) {
      pipe.on('data', (data) => {
        if (dropping) return // nothing takes output any more; keep reading so a process that left the pipe open is not stuck writing
        batch.push(stream, data, Date.now())
        if (batch.len() >= MAX_BATCH && !paused) { paused = true; for (const [p] of pipes) p.pause() }
        schedule()
      })
      pipe.on('close', () => { if (--open === 0) { if (timer !== null) { clearTimeout(timer); timer = null } if (!batch.isEmpty()) job.send(batch.take()); allForwarded() } })
    }

    // Tracker: keeps the job's list of processes up to date, and stops the job when its time is up.
    const tracking = unix ? setInterval(() => refresh(job, false), TRACK_EVERY_MS) : null
    const deadline = timeoutMs == null ? null : setTimeout(() => { job.timedOut = true; void cancel(job, GRACE_MS) }, Math.min(timeoutMs, MAX_SPAWN_TIMEOUT_MS))
    child.on('exit', async (code, signal) => {
      job.reaped = true
      job.stdin = null
      clearInterval(tracking); clearTimeout(deadline)
      // The rest of the output arrives when the pipes close. A process it left running may hold them open: wait a second at most.
      await Promise.race([forwarded, sleep(1000)])
      if (timer !== null) { clearTimeout(timer); timer = null }
      if (!batch.isEmpty()) job.send(batch.take())
      dropping = true
      if (paused) { paused = false; for (const [p] of pipes) p.resume() }
      jobs.delete(id)
      // What the program left running carries on, as on Linux and macOS.
      if (job.group) { const g = job.group; job.group = null; g.letGo() }
      job.send({ code: code ?? null, signal: signal ? signalName(os.constants.signals[signal]) : null, cancelled: job.cancelled, timedOut: job.timedOut })
      job.done = true // the exit is the last message
    })
    return { id, pid: job.pid }
  }

  return {
    spawn: spawnJob,
    /** Stops a job and everything it started; resolves once they have ended. An id that has ended is fine. */
    async cancel(id) { const job = jobs.get(id); if (job) await cancel(job, GRACE_MS) },
    /**
     * Sends bytes (or UTF-8 text) to the input of a job started with `stdin: 'open'`. Resolves once they are handed to the system, so a
     * caller that waits for each write never gets ahead of a program that is slow to read; rejects once the program stopped reading.
     */
    write(id, data) {
      const job = jobs.get(id)
      if (!job?.stdin) return Promise.reject('that program has no open input (it ended, or wasn\'t started with stdin "open")')
      const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : data
      if (!(bytes instanceof Uint8Array)) return Promise.reject('write needs bytes or text')
      if (bytes.length > MAX_WRITE) return Promise.reject(`write is over ${MAX_WRITE} bytes; send it in smaller pieces`)
      const stdin = job.stdin
      return new Promise((resolve, reject) => stdin.write(bytes, (e) => (e ? reject(`the program stopped reading its input (${e.code ?? e.message})`) : resolve())))
    },
    /** Ends a job's input. Nothing happens if it has none, or it has ended. */
    closeStdin(id) { const job = jobs.get(id); if (job?.stdin) { const s = job.stdin; job.stdin = null; s.end() } },
    /** Stops every job (Tinkr closing, the window reloading). */
    async stopAll(grace = GRACE_MS) { await Promise.all([...jobs.values()].map((j) => cancel(j, grace))) },
    count: () => jobs.size,
    /** The running job, for tests that look inside it. */
    job: (id) => jobs.get(id),
  }
}

module.exports = { createProgramJobs, Batch, parseStat, parsePs, adopt, signalName, snapshot, marked, GRACE_MS, STDOUT, STDERR, JOB_VAR, FLUSH_SIZE, FLUSH_EVERY_MS, MIN_GAP_MS }
