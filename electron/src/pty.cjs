// Terminals (port of src-tauri/src/pty.rs): a shell in a PTY per terminal, output as raw bytes over a channel.
const fs = require('node:fs')
const path = require('node:path')
const { childEnv } = require('./hostEnv.cjs')

const STARTUP_VAR = 'TINKR_STARTUP'
// What PowerShell runs for plugins' startup scripts. The paths come one per line in an environment variable, so a path is never
// part of the command and needs no quoting. One script failing shows a warning naming it; the rest still run.
const STARTUP_COMMAND = "$tinkrScripts = $env:TINKR_STARTUP -split [char]10; $env:TINKR_STARTUP = $null; foreach ($tinkrScript in $tinkrScripts) { try { & $tinkrScript } catch { Write-Warning ('Tinkr: a plugin startup script failed: {0} {1}' -f $tinkrScript, $_.Exception.Message) } }; Remove-Variable tinkrScripts, tinkrScript -ErrorAction SilentlyContinue"
// What /bin/sh runs for .sh startup scripts before it becomes the user's shell: `set -f` stops a `*` matching files, `trap : INT`
// makes Ctrl+C stop the script, not the terminal, and `exec "$@"` replaces sh with the shell (keeping sh's process id).
const SH_STARTUP_COMMAND = `set -f; IFS='
'
trap : INT
for tinkr_script in $TINKR_STARTUP; do
  /bin/sh "$tinkr_script" || printf '%s\\n' "Tinkr: a plugin startup script failed: $tinkr_script" >&2
done
unset TINKR_STARTUP
exec "$@"`

/** The shell to start: Windows PowerShell 7 if present, else Windows PowerShell; otherwise $SHELL (a login shell on macOS), else /bin/sh. */
function defaultShell(platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    const onPath = (env.PATH ?? env.Path ?? '').split(path.delimiter).some((d) => d && fs.existsSync(path.join(d, 'pwsh.exe')))
    return { file: onPath ? 'pwsh.exe' : 'powershell.exe', args: ['-NoLogo'] }
  }
  return { file: env.SHELL || '/bin/sh', args: platform === 'darwin' ? ['-l'] : [] }
}

/** Make the shell run plugins' scripts before its first prompt. Returns { file, args, env } to start. */
function withStartupScripts(shell, scripts = [], platform = process.platform) {
  const name = path.basename(shell.file).replace(/\.exe$/i, '')
  const powershell = ['pwsh', 'powershell'].includes(name.toLowerCase())
  const ending = powershell ? '.ps1' : '.sh'
  const mine = scripts.filter((p) => p.length > ending.length && p.toLowerCase().endsWith(ending))
  if (!mine.length || (!powershell && platform === 'win32')) return { ...shell, env: {} }
  const env = { [STARTUP_VAR]: mine.join('\n') }
  if (powershell) return { file: shell.file, args: [...shell.args, '-NoExit', '-Command', STARTUP_COMMAND], env }
  return { file: '/bin/sh', args: ['-c', SH_STARTUP_COMMAND, 'sh', shell.file, ...shell.args], env }
}

/** `pty_spawn` and the rest. `send(channelId, index, message)` delivers to the page's Channel; node-pty is loaded on first use. */
function createTerminals(send) {
  const sessions = new Map()
  let next = 1
  let pty = null
  return {
    spawn({ cwd, cols, rows, startup, onEvent }) {
      if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) throw `not a folder: ${cwd}`
      pty ??= require('@lydell/node-pty')
      const shell = defaultShell()
      const launch = withStartupScripts(shell, startup?.scripts ?? [])
      const env = childEnv({ ...(startup?.env ?? {}), ...launch.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'tinkr' })
      if (!launch.env[STARTUP_VAR]) delete env[STARTUP_VAR] // a Tinkr started from a Tinkr terminal mustn't pass an old list on
      const channel = Number(String(onEvent).split(':')[1])
      let index = 0
      let term
      try { term = pty.spawn(launch.file, launch.args, { name: 'xterm-256color', cols, rows, cwd, env, encoding: null }) }
      catch (e) { throw `couldn't start the shell: ${e.message}` }
      const id = next++
      sessions.set(id, term)
      term.onData((d) => send(channel, index++, d))
      // The exit comes after all output (the page's Channel keeps order by index).
      term.onExit(({ exitCode }) => { sessions.delete(id); send(channel, index++, { exitCode }) })
      return { id, pid: term.pid, shellName: path.basename(shell.file).replace(/\.exe$/i, '') }
    },
    write(id, data) { const t = sessions.get(id); if (!t) throw 'terminal is closed'; t.write(data) },
    resize(id, cols, rows) { const t = sessions.get(id); if (!t) throw 'terminal is closed'; t.resize(cols, rows) },
    kill(id) { try { sessions.get(id)?.kill() } catch { /* already gone */ } },
    stopAll() { for (const t of sessions.values()) try { t.kill() } catch { /* already gone */ } sessions.clear() },
    count: () => sessions.size,
  }
}
module.exports = { defaultShell, withStartupScripts, createTerminals, STARTUP_VAR }
