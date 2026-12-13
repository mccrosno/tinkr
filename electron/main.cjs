// Tinkr's shell in Electron (docs/electron-migration.md). This file only wires the pieces in src/ together:
// the `tinkr-app` and `tinkr-plugin` schemes, the window, and one table of commands the page can invoke
// (the names are the ones the Rust core's commands had, so src/ is unchanged; see preload.cjs).
//
//   TINKR_CONFIG_DIR=<dir> [TINKR_UI=<dist folder>] [TINKR_DEV_URL=http://localhost:1420] electron .
const { app, ipcMain, protocol, net, shell, dialog, screen } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { pathToFileURL } = require('node:url')
const { serve } = require('./src/pluginScheme.cjs')
const { createScope } = require('./src/scope.cjs')
const { createFsHost } = require('./src/fsHost.cjs')
const { createTerminals } = require('./src/pty.cjs')
const { createSidecar } = require('./src/sidecar.cjs')
const { runProgram } = require('./src/programs.cjs')
const { createConfig, isDir } = require('./src/config.cjs')
const { createWindow } = require('./src/window.cjs')

// `electron .` from a checkout sets `defaultApp`; an installed build does not. (`app.isPackaged` is not used: it was true for a checkout here.)
const installed = !process.defaultApp
const REPO = path.resolve(__dirname, '..')
const CFG = process.env.TINKR_CONFIG_DIR || path.join(os.homedir(), '.config', 'tinkr')
const UI = process.env.TINKR_UI || (installed ? path.join(process.resourcesPath, 'ui') : path.join(REPO, 'dist'))
const APP_CFG = path.join(CFG, '.app') // where Tauri keeps config.json and the window state (app_config_dir)
for (const d of [path.join(CFG, 'plugins'), path.join(CFG, 'themes'), APP_CFG]) fs.mkdirSync(d, { recursive: true })
app.setPath('userData', path.join(CFG, '.electron')) // its own Chromium profile: a run never touches another copy's cookies and cache

// Schemes are declared before `ready`. "standard + secure" gives them an origin like https; "corsEnabled" lets the app page import() plugin modules.
const PRIVILEGES = { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
protocol.registerSchemesAsPrivileged([{ scheme: 'tinkr-app', privileges: PRIVILEGES }, { scheme: 'tinkr-plugin', privileges: PRIVILEGES }])

// One running copy, since two would overwrite each other's settings. Not when run from a checkout (like debug builds today), so a development copy can start beside an installed one.
if ((installed || process.env.TINKR_SINGLE === '1') && !app.requestSingleInstanceLock()) app.exit(0)

let main = null // { win, state }
const push = (kind, a, b, c) => { const w = main?.win; if (w && !w.isDestroyed()) w.webContents.send('tk:push', kind, a, b, c) }
const emit = (event, payload) => push('event', event, payload)
const channel = (id, index, message) => push('channel', id, index, message)

const scope = createScope([CFG])
const fsHost = createFsHost(scope, channel)
const terminals = createTerminals(channel)
const sidecar = createSidecar({ repoRoot: REPO, env: { ...process.env, TINKR_CONFIG_DIR: CFG }, emit })
const config = createConfig(APP_CFG)
const unknown = new Map() // commands nothing handles yet (written to TINKR_UNKNOWN_LOG, to see what a port is missing)
const chan = (v) => Number(String(v).split(':')[1])

// Every command the page can invoke. Each one validates its own arguments: this table replaces capabilities/default.json.
const commands = {
  tk_close_handler: () => { main.state.closeHandler = true },
  // sidecar
  sidecar_send: ({ line }) => sidecar.send(line),
  sidecar_pid: () => sidecar.pid(),
  sidecar_restart: () => sidecar.start(),
  // config and scope
  get_config: () => config.get(),
  open_project: ({ path: p }) => { if (!isDir(p)) throw `not a folder: ${p}`; scope.allowDir(p); config.remember(p); return p },
  close_project: () => null,
  allow_file: ({ path: p }) => { scope.allowFile(p) },
  allow_folder: ({ path: p, create }) => { if (create) fs.mkdirSync(p, { recursive: true }); scope.allowDir(p) },
  path_info: ({ path: p }) => { try { const s = fs.statSync(p); return { isDirectory: s.isDirectory(), isFile: s.isFile(), size: s.size } } catch { return null } },
  folder_exists: ({ path: p }) => isDir(p),
  plugins_dir_path: () => path.join(CFG, 'plugins'),
  run_program: (a) => runProgram(a),
  // terminals
  pty_spawn: (a) => terminals.spawn(a),
  pty_write: ({ id, data }) => terminals.write(id, data),
  pty_resize: ({ id, cols, rows }) => terminals.resize(id, cols, rows),
  pty_kill: ({ id }) => terminals.kill(id),
  // features not ported yet: answers the page already handles ("not available")
  pointer_supported: () => false, browser_supported: () => false, capture_native: () => false,
  start_window_drag: () => null, set_window_icon: () => null,
  // plugin:fs
  'plugin:fs|exists': ({ path: p }) => fsHost.exists(p),
  'plugin:fs|read_dir': ({ path: p }) => fsHost.readDir(p),
  'plugin:fs|read_file': ({ path: p }) => fsHost.read(p),
  'plugin:fs|read_text_file': ({ path: p }) => fsHost.read(p),
  'plugin:fs|stat': ({ path: p }) => fsHost.stat(p),
  'plugin:fs|lstat': ({ path: p }) => fsHost.stat(p),
  'plugin:fs|mkdir': ({ path: p, options }) => fsHost.mkdir(p, options?.recursive),
  'plugin:fs|remove': ({ path: p, options }) => fsHost.remove(p, options?.recursive),
  'plugin:fs|rename': ({ oldPath, newPath }) => fsHost.rename(oldPath, newPath),
  'plugin:fs|write_file': (_a, bytes, headers) => fsHost.write(decodeURIComponent(headers.path), bytes),
  'plugin:fs|write_text_file': (_a, bytes, headers) => fsHost.write(decodeURIComponent(headers.path), bytes),
  'plugin:fs|watch': ({ paths, options, onEvent }) => fsHost.watch(paths, options?.recursive !== false, chan(onEvent)),
  'plugin:fs|unwatch': ({ rid }) => fsHost.close(rid),
  'plugin:resources|close': ({ rid }) => fsHost.close(rid), // what a Watcher's `unwatch()` calls
  // plugin:dialog, plugin:opener, plugin:path
  'plugin:dialog|ask': async (a) => (await dialog.showMessageBox(main.win, { message: a.message, buttons: [a.cancelLabel ?? 'Cancel', a.okLabel ?? 'OK'], cancelId: 0, defaultId: 1 })).response === 1,
  'plugin:dialog|open': async (a) => { const r = await dialog.showOpenDialog(main.win, { properties: [a.options?.directory ? 'openDirectory' : 'openFile', ...(a.options?.multiple ? ['multiSelections'] : [])] }); return r.canceled ? null : a.options?.multiple ? r.filePaths : r.filePaths[0] },
  'plugin:dialog|save': async () => { const r = await dialog.showSaveDialog(main.win, {}); return r.canceled ? null : r.filePath },
  'plugin:opener|open_url': async ({ url }) => { if (!/^(https?|mailto):/i.test(url)) throw `not an address Tinkr opens: ${url}`; await shell.openExternal(url) },
  'plugin:opener|reveal_item_in_dir': ({ paths, path: p }) => { for (const x of paths ?? [p]) shell.showItemInFolder(x) },
  'plugin:path|resolve_directory': ({ directory }) => (directory === 7 ? app.getPath('downloads') : os.homedir()), // BaseDirectory.Download = 7, Home = 21
  // plugin:window
  'plugin:window|minimize': () => main.win.minimize(),
  'plugin:window|toggle_maximize': () => (main.win.isMaximized() ? main.win.unmaximize() : main.win.maximize()),
  'plugin:window|maximize': () => main.win.maximize(),
  'plugin:window|unmaximize': () => main.win.unmaximize(),
  'plugin:window|close': () => main.win.close(),
  'plugin:window|destroy': () => { main.state.destroying = true; main.win.close() },
  'plugin:window|is_maximized': () => main.win.isMaximized(),
  'plugin:window|is_focused': () => main.win.isFocused(),
  'plugin:window|scale_factor': () => screen.getDisplayMatching(main.win.getBounds()).scaleFactor,
  'plugin:window|set_effects': () => null, 'plugin:window|set_theme': () => null, // the compositor blurs behind a transparent window by itself
}

app.whenReady().then(() => {
  protocol.handle('tinkr-app', (req) => {
    let p = decodeURIComponent(new URL(req.url).pathname)
    if (p === '/' || !path.extname(p)) p = '/index.html'
    const file = path.join(UI, p)
    if (!scope.inside(UI, file)) return new Response('bad path', { status: 400 })
    return net.fetch(pathToFileURL(file).toString())
  })
  protocol.handle('tinkr-plugin', (req) => serve(path.join(CFG, 'plugins'), path.join(CFG, 'themes'), req.url))
  ipcMain.handle('tk:invoke', async (_e, cmd, json, bytes, headers) => {
    const fn = commands[cmd]
    if (!fn) { unknown.set(cmd, (unknown.get(cmd) ?? 0) + 1); return null }
    try { return await fn(json ? JSON.parse(json) : {}, bytes, headers) }
    catch (e) { throw new Error(typeof e === 'string' ? e : e && e.message ? e.message : String(e)) } // the preload turns it back into a plain string
  })
  main = createWindow({
    preload: path.join(__dirname, 'preload.cjs'), stateFile: path.join(APP_CFG, 'window-state.json'),
    url: process.env.TINKR_DEV_URL || 'tinkr-app://localhost/index.html', noFocus: !!process.env.TINKR_NO_FOCUS, devtools: !!process.env.TINKR_DEVTOOLS,
  })
  sidecar.start()
  if (process.env.TINKR_UNKNOWN_LOG) setInterval(() => fs.writeFileSync(process.env.TINKR_UNKNOWN_LOG, JSON.stringify([...unknown])), 2000)
})
app.on('second-instance', () => { const w = main?.win; if (w) { if (w.isMinimized()) w.restore(); w.focus() } })
app.on('before-quit', () => { sidecar.stop(); terminals.stopAll(); fsHost.closeAll() })
app.on('window-all-closed', () => app.quit())
