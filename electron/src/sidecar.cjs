// The agent sidecar (port of src-tauri/src/sidecar.rs): start it, forward each stdout line (unparsed) and stderr line to the page,
// write the page's requests to stdin, restart it. The main process never parses the protocol.
const { spawn } = require('node:child_process')
const path = require('node:path')
const { childEnv } = require('./hostEnv.cjs')

/** The command that launches it: a compiled exe (packaged builds, TINKR_SIDECAR_EXE) or the TypeScript source with `bun` (development). */
function sidecarCommand(repoRoot, env = process.env) {
  if (env.TINKR_SIDECAR_EXE) return { cmd: env.TINKR_SIDECAR_EXE, args: [] }
  return { cmd: 'bun', args: [path.join(repoRoot, 'sidecar', 'src', 'main.ts')] }
}

/** Calls `onLine(kind, text)` with kind 'line' | 'log' | 'exit' (exit's text is the pid). */
function lines(stream, onLine) {
  let pending = ''
  stream.on('data', (d) => { pending += d; let i; while ((i = pending.indexOf('\n')) >= 0) { onLine(pending.slice(0, i).replace(/\r$/, '')); pending = pending.slice(i + 1) } })
}

function createSidecar({ repoRoot, env, emit }) {
  let child = null
  const stop = () => { if (child) { try { child.kill() } catch { /* already gone */ } child = null } }
  const start = () => {
    stop() // a restart kills the old one first
    const { cmd, args } = sidecarCommand(repoRoot)
    const c = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], env: childEnv(env), windowsHide: true })
    child = c
    if (process.platform === 'win32' && c.pid) { const problem = require('./jobWin32.cjs').adopt(c.pid); if (problem) emit('sidecar://log', `[tinkr] ${problem}`) }
    lines(c.stdout, (l) => emit('sidecar://line', l))
    lines(c.stderr, (l) => emit('sidecar://log', l))
    c.stdin.on('error', () => {})
    c.on('error', (e) => emit('sidecar://log', `failed to start the agent sidecar: ${e.message}`))
    // stdout closing means it exited or crashed; the pid lets the page ignore exits of processes it already replaced.
    c.on('exit', () => emit('sidecar://exit', c.pid))
    return c.pid
  }
  return {
    start, stop,
    send(line) { if (!child) throw 'sidecar is not running'; child.stdin.write(line + '\n') },
    pid: () => child?.pid ?? null,
  }
}
module.exports = { createSidecar, sidecarCommand }
