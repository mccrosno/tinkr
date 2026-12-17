// The debuggers that come with Tinkr: Python (debugpy), JavaScript and TypeScript (Microsoft's js-debug) and C# (netcoredbg). They register through
// the same `api.debug.registerAdapter` any plugin uses.
//
// None of them ships inside Tinkr. The first time you press Debug for a language whose debugger isn't there, a notice says what will be
// downloaded or run, from where, and waits for "Install". Python's comes from `pip`. The other two are release downloads from GitHub: Tinkr
// downloads one fixed version, checks it against the checksum written here before opening it, and keeps it in its own folder
// (`<config>/debug-adapters`). Nothing is installed without the click.

import { host } from '../host'
import { SERVER_SPAWN_OPTIONS } from '../editor/lsp/transport'
import type { DebugAdapterConnector, DebugAdapterDefinition, ProgramJob, TinkrApi } from '../plugins/api'
import type { BuiltInPlugin } from '../plugins/loader'
import { joinPath, parentOf } from '../workspace/fs'
import { failureNote } from './recommendedServers'

const windows = () => typeof navigator !== 'undefined' && /windows/i.test(navigator.userAgent)
const sep = () => (windows() ? '\\' : '/')
/** A path made of parts, with the slashes the system uses (the tools below are told paths as text). */
const path = (...parts: string[]) => parts.join(sep())
const dirOf = (file: string) => parentOf(file)

/** Where the adapters Tinkr downloaded live. */
async function adaptersDir(): Promise<string> {
  return path(parentOf(await host.app.pluginsDir()), 'debug-adapters')
}

/** Runs a short script on the Node that ships inside Tinkr and returns what it printed (no Node on the computer is needed). */
async function nodeEval(api: TinkrApi, script: string, args: string[] = []): Promise<string> {
  const job = api.programs.spawn('node', ['-e', script, ...args], { bundledNode: true })
  const done = await job.done
  return (done.stdout ?? '').trim()
}

/** The SHA-256 of a file, as lower-case hex. */
const sha256Of = (api: TinkrApi, file: string) =>
  nodeEval(api, "const c=require('crypto'),f=require('fs');process.stdout.write(c.createHash('sha256').update(f.readFileSync(process.argv[1])).digest('hex'))", [file])

const fileExists = async (api: TinkrApi, file: string) => (await nodeEval(api, "process.stdout.write(require('fs').existsSync(process.argv[1])?'yes':'no')", [file])) === 'yes'

/** Which of these programs runs? (The first that exits with 0 when asked for its version.) */
async function firstWorking(api: TinkrApi, programs: string[], args: string[]): Promise<string | null> {
  for (const program of programs) {
    try {
      if ((await api.programs.run(program, args, { timeoutMs: 10_000 })).code === 0) return program
    } catch {
      // not installed
    }
  }
  return null
}

/** Asks once, in words, before anything is downloaded or run. */
async function approve(api: TinkrApi, title: string, text: string, confirmButton = 'Install'): Promise<boolean> {
  const answer = await api.alerts.fire({ icon: 'question', title, text, confirmButton, cancelButton: 'Not now' })
  return !!answer.isConfirmed
}

/** Where the program runs from: the open folder, or (a file outside it) nothing special. */
function inFolder(api: TinkrApi, program: string, args: string[], options: Parameters<TinkrApi['programs']['spawn']>[2], root: string | null): ProgramJob {
  if (!root) return api.programs.spawn(program, args, options)
  try {
    return api.programs.spawn(program, args, { ...options, cwd: root })
  } catch {
    return api.programs.spawn(program, args, options)
  }
}

/** The folder a program is started in: the project, or the file's own folder. */
const cwdFor = (file: string, root: string | null) => (root && file.toLowerCase().startsWith(root.toLowerCase()) ? root : dirOf(file))

// --- Python -------------------------------------------------------------------------------------------------------------------------------------

function python(api: TinkrApi): DebugAdapterDefinition {
  let program: string | null = null
  const find = async () => (program ??= await firstWorking(api, ['python', 'python3', 'py'], ['--version']))
  const hasDebugpy = async (p: string) => {
    try {
      return (await api.programs.run(p, ['-c', 'import debugpy'], { timeoutMs: 20_000 })).code === 0
    } catch {
      return false
    }
  }
  return {
    id: 'python',
    name: 'Python (debugpy)',
    extensions: ['py', 'pyw'],
    async problem() {
      const p = await find()
      if (!p) return 'Debugging Python needs Python on this computer (https://www.python.org/downloads/). Install it, then press Debug again.'
      if (await hasDebugpy(p)) return null
      const command = `${p} -m pip install --user debugpy`
      const yes = await approve(api, 'Add the Python debugger?', `Tinkr debugs Python with debugpy, from PyPI. It needs to be installed once. This will run:\n\n${command}`)
      if (!yes) return `Debugging Python needs debugpy. To add it yourself, run:  ${command}`
      const note = api.notifications.info('Installing debugpy…', { duration: 0 })
      try {
        const done = await api.programs.run(p, ['-m', 'pip', 'install', '--user', 'debugpy'], { timeoutMs: 300_000 })
        if (done.code !== 0) return `debugpy didn't install: ${failureNote(done.stderr, done.stdout)}`
      } finally {
        note.dismiss()
      }
      return (await hasDebugpy(p)) ? null : 'debugpy was installed, but Python still can’t find it. Restart Tinkr and try again.'
    },
    start: ({ root }) => inFolder(api, program ?? 'python', ['-m', 'debugpy.adapter'], SERVER_SPAWN_OPTIONS, root),
    launch: ({ path: file, root }) => ({
      type: 'python',
      request: 'launch',
      name: 'Python file',
      program: file,
      cwd: cwdFor(file, root),
      // The program gets a terminal of its own, so `input()` and prompts work.
      console: 'integratedTerminal',
      justMyCode: true,
      args: [],
    }),
  }
}

// --- JavaScript and TypeScript (js-debug) ----------------------------------------------------------------------------------------------------

const JS_DEBUG = {
  version: 'v1.151.0',
  url: 'https://github.com/microsoft/vscode-js-debug/releases/download/v1.151.0/js-debug-dap-v1.151.0.tar.gz',
  sha256: 'e106f4b93e28240a6d02587709c9b243b866f0fa4a2db3fc44d6e7f69bef27d4',
  source: 'github.com/microsoft/vscode-js-debug',
}

/** What the bridge process runs: it connects its input and output to the adapter's socket (js-debug speaks over TCP, a program of ours over a pipe), trying for a few seconds while the adapter starts. */
const BRIDGE = `
const net = require('net');
const port = Number(process.argv[1]);
let tries = 0;
function connect() {
  const socket = net.connect(port, '127.0.0.1');
  socket.on('connect', () => { process.stdin.pipe(socket); socket.pipe(process.stdout); });
  socket.on('error', (e) => {
    if (++tries < 60 && e.code === 'ECONNREFUSED') return setTimeout(connect, 100);
    process.stderr.write(String(e) + '\\n'); process.exit(1);
  });
  socket.on('close', () => process.exit(0));
}
connect();
`

const randomPort = () => 49200 + Math.floor(Math.random() * 15000)

function node(api: TinkrApi): DebugAdapterDefinition {
  const script = async () => path(await adaptersDir(), 'js-debug', JS_DEBUG.version, 'js-debug', 'src', 'dapDebugServer.js')

  async function install(): Promise<string | null> {
    const dir = path(await adaptersDir(), 'js-debug', JS_DEBUG.version)
    const archive = path(dir, 'js-debug.tar.gz')
    const note = api.notifications.info('Installing the JavaScript debugger…', { duration: 0 })
    try {
      const got = await api.programs.run('curl', ['-fsSL', '--create-dirs', '-o', archive, JS_DEBUG.url], { timeoutMs: 300_000 })
      if (got.code !== 0) return `The download failed: ${failureNote(got.stderr, got.stdout)}`
      const hash = await sha256Of(api, archive)
      if (hash !== JS_DEBUG.sha256) return `The file that was downloaded isn't the one Tinkr expects (its checksum is ${hash.slice(0, 12)}…, not ${JS_DEBUG.sha256.slice(0, 12)}…), so it was not opened.`
      const unpacked = await api.programs.run('tar', ['-xzf', archive, '-C', dir], { timeoutMs: 120_000 })
      if (unpacked.code !== 0) return `Unpacking failed: ${failureNote(unpacked.stderr, unpacked.stdout)}`
      return (await fileExists(api, await script())) ? null : 'The debugger was unpacked but its program is not where it should be.'
    } catch (e) {
      return `Couldn't install it: ${e instanceof Error ? e.message : String(e)}`
    } finally {
      note.dismiss()
    }
  }

  return {
    id: 'node',
    name: 'JavaScript and TypeScript (js-debug)',
    extensions: ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts'],
    async problem() {
      const node = await firstWorking(api, ['node'], ['--version'])
      if (!node) return 'Debugging a script needs Node.js on this computer (https://nodejs.org). Install it, then press Debug again.'
      if (await fileExists(api, await script())) return null
      const yes = await approve(
        api,
        'Add the JavaScript debugger?',
        `Tinkr debugs JavaScript and TypeScript with Microsoft's js-debug (${JS_DEBUG.source}). It downloads version ${JS_DEBUG.version} (3 MB) once, checks it against a checksum Tinkr already has, and keeps it in Tinkr's own folder. It runs with your file access, like the programs you debug.\n\n${JS_DEBUG.url}`,
      )
      if (!yes) return `Debugging JavaScript needs js-debug. It is not installed.`
      return install()
    },
    async start({ root }): Promise<DebugAdapterConnector> {
      const entry = await script()
      // The adapter listens on a port of this computer; a program of ours (BRIDGE) carries each connection to the page.
      let server: ProgramJob | null = null
      let port = 0
      for (let attempt = 0; attempt < 4 && !server; attempt++) {
        port = randomPort()
        const job = inFolder(api, 'node', [entry, String(port), '127.0.0.1'], { bundledNode: true, keepOutput: false }, root)
        const listening = await new Promise<boolean>((resolve) => {
          let text = ''
          const timer = setTimeout(() => resolve(false), 10_000)
          job.onOutput((chunk) => {
            text += chunk.text ?? ''
            if (/listening/i.test(text)) {
              clearTimeout(timer)
              resolve(true)
            }
          })
          job.onExit(() => {
            clearTimeout(timer)
            resolve(false)
          })
        })
        if (listening) server = job
        else await job.cancel().catch(() => {})
      }
      if (!server) throw new Error('the JavaScript debugger could not start (no free port, or it stopped at once)')
      const adapter = server
      return {
        connect: () => api.programs.spawn('node', ['-e', BRIDGE, String(port)], { ...SERVER_SPAWN_OPTIONS, bundledNode: true }),
        stop: () => adapter.cancel(),
      }
    },
    launch: ({ path: file, root }) => ({
      type: 'pwa-node',
      request: 'launch',
      name: 'Node script',
      program: file,
      cwd: cwdFor(file, root),
      console: 'integratedTerminal',
      runtimeExecutable: 'node',
      skipFiles: ['<node_internals>/**'],
      sourceMaps: true,
      autoAttachChildProcesses: true,
    }),
  }
}

// --- C# (netcoredbg) ----------------------------------------------------------------------------------------------------------------------------

const NETCOREDBG = {
  version: '3.2.0-1092',
  base: 'https://github.com/Samsung/netcoredbg/releases/download/3.2.0-1092/',
  source: 'github.com/Samsung/netcoredbg',
  assets: {
    win: { file: 'netcoredbg-win64.zip', sha256: '3c410a45fa502415203a94fcb88654af65bf8e3dac158a5527a722e7a6b9274a', unzip: ['-xf'], exe: 'netcoredbg.exe' },
    mac: { file: 'netcoredbg-osx-arm64.zip', sha256: 'f4fa33b3ff874910cc184b4bb3b9c56d0abdf5c6521cee0b144d7c6e4a6e59ea', unzip: ['-xf'], exe: 'netcoredbg' },
    linux: { file: 'netcoredbg-linux-amd64.tar.gz', sha256: '080eb3b2d2152465f599d3b33d1ee6e747794e11cc0a3773ec689f5e5f2c5afa', unzip: ['-xzf'], exe: 'netcoredbg' },
    linuxArm: { file: 'netcoredbg-linux-arm64.tar.gz', sha256: '065ff49badec8a695dbea2de6ab6a330c774a191e426a217ab8cc05250627ccb', unzip: ['-xzf'], exe: 'netcoredbg' },
  },
} as const

function netcoredbgAsset() {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
  if (/windows/i.test(ua)) return NETCOREDBG.assets.win
  if (/mac/i.test(ua)) return NETCOREDBG.assets.mac
  return /aarch64|arm64/i.test(ua) ? NETCOREDBG.assets.linuxArm : NETCOREDBG.assets.linux
}

function csharp(api: TinkrApi): DebugAdapterDefinition {
  const asset = netcoredbgAsset()
  const exe = async () => path(await adaptersDir(), 'netcoredbg', NETCOREDBG.version, 'netcoredbg', asset.exe)

  async function install(): Promise<string | null> {
    const dir = path(await adaptersDir(), 'netcoredbg', NETCOREDBG.version)
    const archive = path(dir, asset.file)
    const note = api.notifications.info('Installing the C# debugger…', { duration: 0 })
    try {
      const got = await api.programs.run('curl', ['-fsSL', '--create-dirs', '-o', archive, NETCOREDBG.base + asset.file], { timeoutMs: 300_000 })
      if (got.code !== 0) return `The download failed: ${failureNote(got.stderr, got.stdout)}`
      const hash = await sha256Of(api, archive)
      if (hash !== asset.sha256) return `The file that was downloaded isn't the one Tinkr expects (its checksum is ${hash.slice(0, 12)}…, not ${asset.sha256.slice(0, 12)}…), so it was not opened.`
      const unpacked = await api.programs.run('tar', [...asset.unzip, archive, '-C', dir], { timeoutMs: 120_000 })
      if (unpacked.code !== 0) return `Unpacking failed: ${failureNote(unpacked.stderr, unpacked.stdout)}`
      return (await fileExists(api, await exe())) ? null : 'The debugger was unpacked but its program is not where it should be.'
    } catch (e) {
      return `Couldn't install it: ${e instanceof Error ? e.message : String(e)}`
    } finally {
      note.dismiss()
    }
  }

  /** The nearest project file above `file` (`.csproj`), by looking up the folders. Null: a lone file. */
  async function projectOf(file: string, root: string | null): Promise<string | null> {
    let dir = dirOf(file)
    for (let i = 0; i < 12; i++) {
      try {
        const entries = await host.fs.readDir({ path: dir })
        const found = entries.find((e) => e.isFile && /\.csproj$/i.test(e.name))
        if (found) return joinPath(dir, found.name)
      } catch {
        return null
      }
      if (root && dir === root) return null
      const up = dirOf(dir)
      if (!up || up === dir) return null
      dir = up
    }
    return null
  }

  return {
    id: 'csharp',
    name: 'C# (netcoredbg)',
    extensions: ['cs'],
    async problem() {
      const dotnet = await firstWorking(api, ['dotnet'], ['--version'])
      if (!dotnet) return 'Debugging C# needs the .NET SDK on this computer (https://dotnet.microsoft.com/download). Install it, then press Debug again.'
      if (await fileExists(api, await exe())) return null
      const yes = await approve(
        api,
        'Add the C# debugger?',
        `Tinkr debugs C# with Samsung's netcoredbg (${NETCOREDBG.source}). It downloads version ${NETCOREDBG.version} (3.5 MB) once, checks it against a checksum Tinkr already has, and keeps it in Tinkr's own folder. It runs with your file access, like the programs you debug.\n\n${NETCOREDBG.base}${asset.file}`,
      )
      if (!yes) return 'Debugging C# needs netcoredbg. It is not installed.'
      return install()
    },
    start: async ({ root }) => inFolder(api, await exe(), ['--interpreter=vscode'], SERVER_SPAWN_OPTIONS, root),
    async launch({ path: file, root }) {
      const project = await projectOf(file, root)
      if (!project) throw new Error('This file is not in a .NET project (no .csproj above it), so there is no program to build and debug.')
      const folder = dirOf(project)
      const note = api.notifications.info('Building the project…', { duration: 0 })
      try {
        const built = await api.programs.run('dotnet', ['build', project, '-nologo', '-v:q', '-clp:NoSummary'], { timeoutMs: 600_000 })
        if (built.code !== 0) throw new Error(`The build failed:\n${(built.stdout || built.stderr).split(/\r?\n/).filter((l) => /error/i.test(l)).slice(0, 5).join('\n') || failureNote(built.stderr, built.stdout)}`)
        const target = (await api.programs.run('dotnet', ['msbuild', project, '-getProperty:TargetPath', '-nologo'], { timeoutMs: 60_000 })).stdout.trim()
        if (!target || /[\r\n]/.test(target)) throw new Error('The build worked, but the program it made could not be found.')
        return { type: 'coreclr', request: 'launch', name: '.NET project', program: target, args: [], cwd: folder, stopAtEntry: false, console: 'integratedTerminal' }
      } finally {
        note.dismiss()
      }
    },
  }
}

export const debugAdapters: BuiltInPlugin = {
  manifest: { name: 'debug-adapters', displayName: 'Debug adapters', version: 'built-in' },
  activate(api) {
    api.debug.registerAdapter(python(api))
    api.debug.registerAdapter(node(api))
    api.debug.registerAdapter(csharp(api))
  },
}
