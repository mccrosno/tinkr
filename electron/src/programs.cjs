// Running a program for a plugin (port of src-tauri/src/programs.rs): started directly with a list of arguments, never
// through a shell, so nothing in an argument is read as shell syntax; a time limit; each output kept up to a cap.
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const { childEnv } = require('./hostEnv.cjs')

const MAX_OUTPUT = 10 * 1024 * 1024
const MAX_TIMEOUT_MS = 10 * 60 * 1000

/** A bare program name, to be found on PATH: "gh", not "C:\tools\gh.exe" or "./gh". The user approves names, so a name mustn't be able to mean "that file over there". */
const isProgramName = (name) => !!name && !name.startsWith('.') && /^[A-Za-z0-9._-]+$/.test(name)

/**
 * Resolves to { code, stdout, stderr, truncated }; rejects with a message (a string, like the Rust one) when it can't run or is stopped.
 * @param {Partial<import('../../shared/host').ProgramRequest> & { program: string }} request
 * @param {NodeJS.ProcessEnv} [base]
 * @returns {Promise<import('../../shared/host').ProgramResult>}
 */
function runProgram({ program, args = [], cwd, input, timeoutMs, env }, base = process.env) {
  return new Promise((resolve, reject) => {
    if (!isProgramName(program)) return reject(`"${program}" isn't a program name (use a bare name such as "gh", not a path)`)
    const dir = cwd || require('node:os').homedir()
    if (!(fs.existsSync(dir) && fs.statSync(dir).isDirectory())) return reject(`${dir} isn't a folder`)
    const limit = Math.min(timeoutMs ?? MAX_TIMEOUT_MS, MAX_TIMEOUT_MS)
    // With no input the program sees an empty stdin ('ignore'), so it can't sit waiting for typing.
    const child = spawn(program, args, { cwd: dir, env: childEnv(env ?? {}, base), stdio: [input != null ? 'pipe' : 'ignore', 'pipe', 'pipe'], windowsHide: true })
    const cap = { stdout: { chunks: [], size: 0, cut: false, closed: false }, stderr: { chunks: [], size: 0, cut: false, closed: false } }
    for (const name of ['stdout', 'stderr']) {
      const c = cap[name]
      child[name].on('data', (d) => {
        const room = MAX_OUTPUT - c.size
        if (d.length > room) { c.cut = true; d = d.subarray(0, Math.max(0, room)) } // past the limit keep reading (and dropping) so the program can finish
        c.size += d.length; c.chunks.push(d)
      })
      child[name].on('close', () => { c.closed = true })
    }
    if (input != null) { child.stdin.on('error', () => {}); child.stdin.end(input) } // a write error just means the program stopped reading
    let settled = false
    const timer = setTimeout(() => { if (settled) return; settled = true; child.kill('SIGKILL'); reject(`${program} didn't finish within ${limit} ms and was stopped`) }, limit)
    child.on('error', (e) => {
      if (settled) return; settled = true; clearTimeout(timer)
      reject(e.code === 'ENOENT' ? `couldn't find "${program}" (is it installed and on your PATH?)` : `couldn't start ${program}: ${e.message}`)
    })
    child.on('exit', (code) => {
      if (settled) return; settled = true; clearTimeout(timer)
      // A program can leave a background process holding the pipe open, so wait for the pipes to close for no more than a second.
      const started = Date.now()
      const done = () => {
        if ((cap.stdout.closed && cap.stderr.closed) || Date.now() - started > 1000) {
          const text = (c) => Buffer.concat(c.chunks).toString('utf8')
          return resolve({ code, stdout: text(cap.stdout), stderr: text(cap.stderr), truncated: cap.stdout.cut || cap.stderr.cut })
        }
        setTimeout(done, 10)
      }
      done()
    })
  })
}
module.exports = { runProgram, isProgramName, MAX_OUTPUT, MAX_TIMEOUT_MS }
