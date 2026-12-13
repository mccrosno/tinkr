// Spike (docs/electron-migration.md): Tinkr's shell in Electron. Everything the Rust core does that
// this spike proves is here, in plain Node: window, tinkr-plugin scheme, fs with a folder scope,
// PTY, sidecar over stdio, programs, config. One file on purpose, so it can be read top to bottom.
//
//   TINKR_CONFIG_DIR=<dir> [TINKR_UI=<dist folder>] [TINKR_DEV_URL=http://localhost:1420] electron .
const { app, BrowserWindow, ipcMain, protocol, net, shell, dialog, screen } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawn } = require('node:child_process')
const { pathToFileURL } = require('node:url')
const pty = require('@lydell/node-pty')

const REPO = path.resolve(__dirname, '..', '..')
const CFG = process.env.TINKR_CONFIG_DIR || path.join(os.homedir(), '.config', 'tinkr')
const UI = process.env.TINKR_UI || path.join(REPO, 'dist')
const APP_CFG = path.join(CFG, '.app') // where Tauri keeps config.json (app_config_dir)
fs.mkdirSync(path.join(CFG, 'plugins'), { recursive: true })
fs.mkdirSync(path.join(CFG, 'themes'), { recursive: true })
fs.mkdirSync(APP_CFG, { recursive: true })

// An isolated Chromium profile too, so a spike run never touches another copy's cookies/cache.
app.setPath('userData', path.join(CFG, '.electron'))

// Schemes must be declared before `ready`. "standard + secure" gives them an origin like https,
// "corsEnabled" lets the app page import() plugin modules from the other scheme.
protocol.registerSchemesAsPrivileged([
  { scheme: 'tinkr-app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  { scheme: 'tinkr-plugin', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
])

// ---------- fs scope (what Tauri's fs plugin scope does) ----------
const scope = { dirs: [CFG], files: new Set() }
const inside = (root, p) => { const r = path.relative(root, p); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)) }
function allowed(p) {
  const abs = path.resolve(p)
  return scope.dirs.some((d) => inside(d, abs)) || scope.files.has(abs)
}
const guard = (p) => { if (!allowed(p)) throw new Error(`forbidden path: ${p}`); return p }

// ---------- tinkr-plugin://localhost/<plugin>/<version>/<path> (plugins.rs `resolve_in`) ----------
function resolvePlugin(urlPath) {
  const segs = urlPath.split('/').filter((s, i) => !(i === 0 && s === ''))
  let decoded
  try { decoded = segs.map(decodeURIComponent) } catch { return null }
  if (decoded.length < 3 || decoded.some((s) => !s || s.startsWith('.') || s.includes('/') || s.includes('\\') || s === '..')) return null
  const [name, , ...rest] = decoded
  for (const root of [path.join(CFG, 'plugins'), path.join(CFG, 'themes')]) {
    const dir = path.join(root, name)
    if (fs.existsSync(dir)) return path.join(dir, ...rest)
  }
  return null
}
const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.html': 'text/html', '.wasm': 'application/wasm' }
const mime = (f) => MIME[path.extname(f).toLowerCase()] || 'application/octet-stream'

// ---------- window ----------
let win = null
let closeHandler = false
const push = (kind, a, b, c) => { if (win && !win.isDestroyed()) win.webContents.send('tk:push', kind, a, b, c) }
const emit = (event, payload) => push('event', event, payload)

function createWindow() {
  win = new BrowserWindow({
    width: 1100, height: 760, minWidth: 480, minHeight: 360,
    frame: false, transparent: true, backgroundColor: '#00000000', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  win.once('ready-to-show', () => { if (process.env.TINKR_NO_FOCUS) win.showInactive(); else win.show() })
  // Frameless dragging: Tauri's injected script drags `data-tauri-drag-region`; Electron wants CSS.
  win.webContents.on('did-finish-load', () => win.webContents.insertCSS(
    '[data-tauri-drag-region]{-webkit-app-region:drag}[data-tauri-drag-region] :is(button,input,a,select,textarea,[role=button]){-webkit-app-region:no-drag}'))
  // The UI may ask to confirm closing (`onCloseRequested`): hand it the event, and wait.
  win.on('close', (e) => { if (closeHandler && !win.__destroy) { e.preventDefault(); emit('tauri://close-requested', null) } })
  win.on('maximize', () => emit('tauri://resize', null))
  if (process.env.TINKR_DEV_URL) win.loadURL(process.env.TINKR_DEV_URL)
  else win.loadURL('tinkr-app://localhost/index.html')
  if (process.env.TINKR_DEVTOOLS) win.webContents.openDevTools({ mode: 'detach' })
}

// ---------- sidecar: stdio JSON lines (sidecar.rs) ----------
let sidecar = null
function startSidecar() {
  stopSidecar()
  const exe = process.env.TINKR_SIDECAR_EXE
  const [cmd, args] = exe ? [exe, []] : ['bun', [path.join(REPO, 'sidecar', 'src', 'main.ts')]]
  const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, TINKR_CONFIG_DIR: CFG } })
  sidecar = child
  let out = '', err = ''
  child.stdout.on('data', (d) => { out += d; let i; while ((i = out.indexOf('\n')) >= 0) { emit('sidecar://line', out.slice(0, i)); out = out.slice(i + 1) } })
  child.stderr.on('data', (d) => { err += d; let i; while ((i = err.indexOf('\n')) >= 0) { emit('sidecar://log', err.slice(0, i)); err = err.slice(i + 1) } })
  child.on('error', (e) => emit('sidecar://log', `failed to start the agent sidecar: ${e.message}`))
  child.on('exit', () => emit('sidecar://exit', child.pid))
  return child.pid
}
function stopSidecar() { if (sidecar) { try { sidecar.kill() } catch {} sidecar = null } }

// ---------- terminals (pty.rs) ----------
const ptys = new Map()
let nextPty = 1
function ptySpawn({ cwd, cols, rows, startup, onEvent }) {
  if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) throw new Error(`not a folder: ${cwd}`)
  const shellPath = process.env.SHELL || '/bin/sh'
  const channel = Number(String(onEvent).split(':')[1])
  let index = 0
  const term = pty.spawn(shellPath, [], { name: 'xterm-256color', cols, rows, cwd, env: { ...process.env, ...(startup?.env ?? {}), TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'tinkr' }, encoding: null })
  const id = nextPty++
  ptys.set(id, term)
  term.onData((d) => push('channel', channel, index++, d))
  term.onExit(({ exitCode }) => { ptys.delete(id); push('channel', channel, index++, { exitCode }) })
  return { id, pid: term.pid, shellName: path.basename(shellPath) }
}

// ---------- fs plugin (tauri-plugin-fs), with the scope ----------
function watch(args) {
  const channel = Number(String(args.onEvent).split(':')[1])
  let index = 0
  const w = args.paths.map((p) => fs.watch(guard(p), { recursive: args.options?.recursive !== false }, (kind, name) =>
    push('channel', channel, index++, { type: kind === 'rename' ? { create: { kind: 'any' } } : { modify: { kind: 'any' } }, paths: [path.join(p, name ?? '')], attrs: {} })))
  const rid = nextPty++ + 1000
  watchers.set(rid, w)
  return rid
}
const watchers = new Map()
const statOf = (p) => { const s = fs.statSync(p); return { isFile: s.isFile(), isDirectory: s.isDirectory(), isSymlink: false, size: s.size, mtime: s.mtimeMs, atime: s.atimeMs, birthtime: s.birthtimeMs, readonly: false, fileAttributes: null, dev: s.dev, ino: s.ino, mode: s.mode, nlink: s.nlink, uid: s.uid, gid: s.gid, rdev: s.rdev, blksize: s.blksize, blocks: s.blocks } }

// ---------- config.json (config.rs) ----------
const cfgFile = () => path.join(APP_CFG, 'config.json')
const loadCfg = () => { try { return { lastProject: null, recentProjects: [], ...JSON.parse(fs.readFileSync(cfgFile(), 'utf8')) } } catch { return { lastProject: null, recentProjects: [] } } }
const isDir = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } }

// ---------- programs (programs.rs): no shell, time limit, output cap ----------
function runProgram({ program, args, cwd, input, timeoutMs, env }) {
  return new Promise((resolve, reject) => {
    const MAX = 10 * 1024 * 1024
    const c = spawn(program, args, { cwd: cwd || os.homedir(), env: { ...process.env, ...(env ?? {}) }, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = '', stderr = '', truncated = false
    const add = (cur, d) => { const s = cur + d; if (s.length > MAX) { truncated = true; return s.slice(0, MAX) } return s }
    c.stdout.on('data', (d) => { stdout = add(stdout, d) }); c.stderr.on('data', (d) => { stderr = add(stderr, d) })
    const timer = setTimeout(() => c.kill('SIGKILL'), Math.min(timeoutMs, 600000))
    c.on('error', (e) => { clearTimeout(timer); reject(e.message) })
    c.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr, truncated }) })
    c.stdin.on('error', () => {}); c.stdin.end(input ?? '')
  })
}

const unknown = new Map()
async function handle(cmd, a, bytes, headers) {
  switch (cmd) {
    case 'tk_close_handler': closeHandler = true; return null
    // --- sidecar
    case 'sidecar_send': if (!sidecar) throw 'sidecar is not running'; sidecar.stdin.write(a.line + '\n'); return null
    case 'sidecar_pid': return sidecar?.pid ?? null
    case 'sidecar_restart': return startSidecar()
    // --- config and scope
    case 'get_config': { const c = loadCfg(); return { lastProject: c.lastProject && isDir(c.lastProject) ? c.lastProject : null, recentProjects: c.recentProjects.filter(isDir) } }
    case 'open_project': {
      if (!isDir(a.path)) throw `not a folder: ${a.path}`
      scope.dirs.push(path.resolve(a.path))
      const c = loadCfg(); c.lastProject = a.path; c.recentProjects = [a.path, ...c.recentProjects.filter((p) => p !== a.path)].slice(0, 10)
      fs.writeFileSync(cfgFile(), JSON.stringify(c, null, 2)); return a.path
    }
    case 'close_project': return null
    case 'allow_file': scope.files.add(path.resolve(a.path)); return null
    case 'allow_folder': if (a.create) fs.mkdirSync(a.path, { recursive: true }); scope.dirs.push(path.resolve(a.path)); return null
    case 'path_info': { try { const s = fs.statSync(a.path); return { isDirectory: s.isDirectory(), isFile: s.isFile(), size: s.size } } catch { return null } }
    case 'folder_exists': return isDir(a.path)
    case 'plugins_dir_path': return path.join(CFG, 'plugins')
    case 'run_program': return runProgram({ program: a.program, args: a.args, cwd: a.cwd, input: a.input, timeoutMs: a.timeoutMs, env: a.env })
    // --- pty
    case 'pty_spawn': return ptySpawn(a)
    case 'pty_write': { const t = ptys.get(a.id); if (!t) throw 'terminal is closed'; t.write(a.data); return null }
    case 'pty_resize': { const t = ptys.get(a.id); if (!t) throw 'terminal is closed'; t.resize(a.cols, a.rows); return null }
    case 'pty_kill': { const t = ptys.get(a.id); if (t) t.kill(); return null }
    // --- features the spike leaves out: "not available" answers the UI already handles
    case 'pointer_supported': case 'browser_supported': case 'capture_native': return false
    case 'start_window_drag': return null
    case 'set_window_icon': return null
    // --- fs plugin
    case 'plugin:fs|exists': return allowed(a.path) && fs.existsSync(a.path)
    case 'plugin:fs|read_dir': return fs.readdirSync(guard(a.path), { withFileTypes: true }).map((e) => ({ name: e.name, isDirectory: e.isDirectory(), isFile: e.isFile(), isSymlink: e.isSymbolicLink() }))
    case 'plugin:fs|read_file': case 'plugin:fs|read_text_file': return fs.readFileSync(guard(a.path))
    case 'plugin:fs|stat': case 'plugin:fs|lstat': return statOf(guard(a.path))
    case 'plugin:fs|mkdir': fs.mkdirSync(guard(a.path), { recursive: !!a.options?.recursive }); return null
    case 'plugin:fs|remove': fs.rmSync(guard(a.path), { recursive: !!a.options?.recursive, force: false }); return null
    case 'plugin:fs|rename': fs.renameSync(guard(a.oldPath), guard(a.newPath)); return null
    case 'plugin:fs|write_file': case 'plugin:fs|write_text_file': fs.writeFileSync(guard(decodeURIComponent(headers.path)), Buffer.from(bytes)); return null
    case 'plugin:fs|watch': return watch(a)
    case 'plugin:fs|unwatch': for (const w of watchers.get(a.rid) ?? []) w.close(); watchers.delete(a.rid); return null
    // --- dialog, opener, path, window
    case 'plugin:dialog|ask': case 'plugin:dialog|confirm': return (await dialog.showMessageBox(win, { message: a.message, buttons: [a.cancelLabel ?? 'Cancel', a.okLabel ?? 'OK'], cancelId: 0, defaultId: 1 })).response === 1
    case 'plugin:dialog|open': { const r = await dialog.showOpenDialog(win, { properties: [a.options?.directory ? 'openDirectory' : 'openFile', ...(a.options?.multiple ? ['multiSelections'] : [])] }); return r.canceled ? null : (a.options?.multiple ? r.filePaths : r.filePaths[0]) }
    case 'plugin:dialog|save': { const r = await dialog.showSaveDialog(win, {}); return r.canceled ? null : r.filePath }
    case 'plugin:opener|open_url': await shell.openExternal(a.url); return null
    case 'plugin:opener|reveal_item_in_dir': for (const p of a.paths ?? [a.path]) shell.showItemInFolder(p); return null
    case 'plugin:path|resolve_directory': return a.directory === 7 ? app.getPath('downloads') : os.homedir() // BaseDirectory.Download = 7, Home = 21
    case 'plugin:window|minimize': win.minimize(); return null
    case 'plugin:window|toggle_maximize': win.isMaximized() ? win.unmaximize() : win.maximize(); return null
    case 'plugin:window|close': win.close(); return null
    case 'plugin:window|destroy': win.__destroy = true; win.close(); return null
    case 'plugin:window|is_maximized': return win.isMaximized()
    case 'plugin:window|maximize': win.maximize(); return null
    case 'plugin:window|unmaximize': win.unmaximize(); return null
    case 'plugin:window|is_focused': return win.isFocused()
    case 'plugin:window|scale_factor': return screen.getDisplayMatching(win.getBounds()).scaleFactor
    case 'plugin:window|set_effects': case 'plugin:window|set_theme': return null // Hyprland blurs behind a transparent window by itself
    default:
      unknown.set(cmd, (unknown.get(cmd) ?? 0) + 1)
      return null
  }
}

app.whenReady().then(() => {
  protocol.handle('tinkr-app', (req) => {
    let p = decodeURIComponent(new URL(req.url).pathname)
    if (p === '/' || !path.extname(p)) p = '/index.html'
    const file = path.join(UI, p)
    if (!inside(UI, file)) return new Response('bad path', { status: 400 })
    return net.fetch(pathToFileURL(file).toString())
  })
  protocol.handle('tinkr-plugin', (req) => {
    const file = resolvePlugin(new URL(req.url).pathname)
    if (!file) return new Response('bad plugin path', { status: 400 })
    try {
      return new Response(fs.readFileSync(file), { headers: { 'content-type': mime(file), 'access-control-allow-origin': '*', 'cache-control': 'no-store' } })
    } catch { return new Response('not found', { status: 404 }) }
  })
  ipcMain.handle('tk:invoke', async (_e, cmd, json, bytes, headers) => {
    try { return await handle(cmd, json ? JSON.parse(json) : {}, bytes, headers) }
    catch (e) { throw new Error(String(e && e.message ? e.message : e)) }
  })
  createWindow()
  startSidecar()
  if (process.env.TINKR_UNKNOWN_LOG) setInterval(() => fs.writeFileSync(process.env.TINKR_UNKNOWN_LOG, JSON.stringify([...unknown])), 2000)
})
app.on('before-quit', () => { stopSidecar(); for (const t of ptys.values()) try { t.kill() } catch {} })
app.on('window-all-closed', () => app.quit())
