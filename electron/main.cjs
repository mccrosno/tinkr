// Tinkr's shell in Electron. This file only wires the pieces in src/ together:
// the `tinkr-app` and `tinkr-plugin` schemes, the window, and one table of commands the page can invoke
// (the names are the ones the Rust core's commands had, so src/ is unchanged; see preload.cjs).
//
//   TINKR_CONFIG_DIR=<dir> [TINKR_UI=<dist folder>] [TINKR_DEV_URL=http://localhost:1420] electron .
const electron = require('electron')
const { app, ipcMain, protocol, net, shell, dialog, screen, session, nativeImage, nativeTheme, desktopCapturer, Menu } = electron
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { pathToFileURL } = require('node:url')
const { serve } = require('./src/pluginScheme.cjs')
const { createScope } = require('./src/scope.cjs')
const dialogs = require('./src/dialogs.cjs')
const { createFsHost } = require('./src/fsHost.cjs')
const { createTerminals } = require('./src/pty.cjs')
const { createSidecar } = require('./src/sidecar.cjs')
const { runProgram } = require('./src/programs.cjs')
const { createProgramJobs } = require('./src/programJobs.cjs')
const { loginShellPath, mergePaths } = require('./src/hostEnv.cjs')
const { createConfig, isDir } = require('./src/config.cjs')
const { createWindow } = require('./src/window.cjs')
const { createBrowser } = require('./src/browser.cjs')
const { createMapTiles } = require('./src/mapTiles.cjs')
const { readDataFile, newExport } = require('./src/files.cjs')
const { createOpenDocument } = require('./src/documents.cjs')
const { iconSide, rgbaToBgra, rawFrame } = require('./src/images.cjs')
const { createPointer } = require('./src/pointer.cjs')
const { materialOf, themeSource, permits, originOf, windowIsOpaque } = require('./src/effects.cjs')

// `electron .` from a checkout sets `defaultApp`; an installed build does not. (`app.isPackaged` is not used: it was true for a checkout here.)
const installed = !process.defaultApp
const REPO = path.resolve(__dirname, '..')
const CFG = process.env.TINKR_CONFIG_DIR || path.join(os.homedir(), '.config', 'tinkr')
const UI = process.env.TINKR_UI || (installed ? path.join(process.resourcesPath, 'ui') : path.join(REPO, 'dist'))
const APP_CFG = path.join(CFG, '.app') // where Tauri keeps config.json and the window state (app_config_dir)
for (const d of [path.join(CFG, 'plugins'), path.join(CFG, 'themes'), APP_CFG]) fs.mkdirSync(d, { recursive: true })
// An installed copy runs the compiled sidecar that the installer puts beside the app; a checkout runs its source with `bun`.
if (installed && !process.env.TINKR_SIDECAR_EXE) process.env.TINKR_SIDECAR_EXE = path.join(process.resourcesPath, process.platform === 'win32' ? 'tinkr-sidecar.exe' : 'tinkr-sidecar')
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
const programJobs = createProgramJobs({ send: channel, group: process.platform === 'win32' ? require('./src/jobWin32.cjs') : null })
const browser = createBrowser({ electron, getWindow: () => main?.win, emit: (payload) => emit('browser://event', payload) })
const mapTile = createMapTiles({ cacheDir: path.join(CFG, '.cache', 'map-tiles') })
// The Win32 calls are loaded only on Windows (koffi is a native module); elsewhere holding the pointer is "not supported".
const pointer = createPointer({
  win32: process.platform === 'win32' ? require('./src/pointerWin32.cjs') : null,
  hwndOf: () => { const b = main.win.getNativeWindowHandle(); return Number(b.length >= 8 ? b.readBigUInt64LE(0) : b.readUInt32LE(0)) },
})
let pointerIndex = 0 // numbers the messages of the pointer's channel, which the page reads in order
const unknown = new Map() // commands nothing handles yet (written to TINKR_UNKNOWN_LOG, to see what a port is missing)
const chan = (v) => Number(String(v).split(':')[1])

/** A picture of the window's page. */
async function grab() {
  const w = main?.win
  if (!w || w.isDestroyed() || w.isMinimized() || !w.isVisible()) throw "Tinkr's window is minimized or hidden, so there is nothing to capture."
  return w.webContents.capturePage()
}
function setIcon(bgra, side) {
  const image = nativeImage.createFromBitmap(bgra, { width: side, height: side })
  main.win.setIcon(image)
}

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
  close_project: () => config.forget(),
  allow_file: ({ path: p }) => { scope.allowFile(p) },
  // a project's file (a PDF, say) in the system's program for it; documents only (documents.cjs)
  open_document: createOpenDocument({ scope, projectsDir: path.join(CFG, 'chat-projects'), open: (file) => shell.openPath(file) }),
  allow_folder: ({ path: p, create }) => { if (create) fs.mkdirSync(p, { recursive: true }); scope.allowDir(p) },
  path_info: ({ path: p }) => { try { const s = fs.statSync(p); return { isDirectory: s.isDirectory(), isFile: s.isFile(), size: s.size } } catch { return null } },
  folder_exists: ({ path: p }) => isDir(p),
  plugins_dir_path: () => path.join(CFG, 'plugins'),
  run_program: (a) => runProgram(a),
  program_spawn: ({ onEvent, ...request }) => programJobs.spawn({ ...request, channel: chan(onEvent) }),
  program_cancel: ({ id }) => programJobs.cancel(id),
  // terminals
  pty_spawn: (a) => terminals.spawn(a),
  pty_write: ({ id, data }) => terminals.write(id, data),
  pty_resize: ({ id, cols, rows }) => terminals.resize(id, cols, rows),
  pty_kill: ({ id }) => terminals.kill(id),
  read_data_file: ({ folder, file }) => readDataFile(scope, folder, file),
  new_export: ({ path: p }) => newExport(scope, p),
  map_tile: (a) => mapTile(a),
  // pictures of the window: `capturePage` draws what the page shows, not what the system draws behind it
  capture_window: async () => (await grab()).toPNG(),
  capture_frame: async () => { const image = await grab(); const { width, height } = image.getSize(); return rawFrame(width, height, image.toBitmap()) },
  capture_native: () => false, // the page then uses `getDisplayMedia`, answered by the handler below
  set_window_icon: ({ small, big }) => { iconSide(small); const side = iconSide(big); setIcon(rgbaToBgra(big), side) },
  start_window_drag: () => null, // the title bar is a CSS drag region (window.cjs)
  // the Browser panel
  browser_supported: () => browser.supported(),
  browser_open: ({ url, bounds }) => browser.open(url, bounds),
  browser_place: ({ bounds, holes, visible }) => browser.place(bounds, holes, visible),
  browser_navigate: ({ url }) => browser.navigate(url),
  browser_action: ({ action }) => browser.action(action),
  browser_keys: ({ chords }) => browser.keys(chords),
  browser_close: () => browser.close(),
  browser_text: () => browser.text(),
  browser_devtools: ({ method, params }) => browser.devtools(method, params),
  browser_snapshot: () => browser.snapshot(),
  browser_console_capture: ({ enabled }) => browser.consoleCapture(enabled),
  // holding and moving the mouse pointer (Windows only)
  pointer_supported: () => pointer.supported(),
  pointer_hold: ({ area, scale, onEvent }) => { const id = chan(onEvent); return pointer.hold({ area, scale, events: (m) => channel(id, pointerIndex++, m) }) },
  pointer_area: (a) => pointer.area(a),
  pointer_alive: (a) => pointer.alive(a),
  pointer_release: (a) => pointer.release(a),
  pointer_move: (a) => pointer.move(a),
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
  // `ask`, `confirm` and `message` of the dialog plugin all arrive here; the answer is the label that was pressed.
  'plugin:dialog|message': (a) => dialogs.message((o) => dialog.showMessageBox(main.win, o), a),
  'plugin:dialog|ask': async (a) => (await dialog.showMessageBox(main.win, { message: a.message, buttons: [a.cancelLabel ?? 'Cancel', a.okLabel ?? 'OK'], cancelId: 0, defaultId: 1 })).response === 1,
  // As the Tauri dialog plugin does, a file the user picks can be read and written from then on.
  'plugin:dialog|open': async (a) => {
    const r = await dialog.showOpenDialog(main.win, { properties: [a.options?.directory ? 'openDirectory' : 'openFile', ...(a.options?.multiple ? ['multiSelections'] : [])] })
    if (r.canceled) return null
    if (!a.options?.directory) for (const f of r.filePaths) scope.allowFile(f)
    return a.options?.multiple ? r.filePaths : r.filePaths[0]
  },
  'plugin:dialog|save': async (a) => {
    const r = await dialog.showSaveDialog(main.win, { title: a.options?.title, defaultPath: a.options?.defaultPath })
    if (r.canceled || !r.filePath) return null
    scope.allowFile(r.filePath)
    return r.filePath
  },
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
  // What shows behind the window: Windows 11 materials. Elsewhere the compositor blurs behind a transparent window by itself.
  'plugin:window|set_effects': ({ value }) => { if (process.platform === 'win32') main.win.setBackgroundMaterial(materialOf(value)) },
  'plugin:window|set_theme': ({ value }) => { nativeTheme.themeSource = themeSource(value) },
}

app.whenReady().then(() => {
  // The app's page may use notifications, sharing a window or screen, and the clipboard; no page may use anything else.
  const ses = session.defaultSession
  const DEV_ORIGIN = process.env.TINKR_DEV_URL ? new URL(process.env.TINKR_DEV_URL).origin : null
    ses.setPermissionRequestHandler((wc, permission, cb, details) => {
    // Some requests (the clipboard's) carry no `requestingUrl`: the page that asked is the one the request came from.
    const origin = originOf(details?.requestingUrl || wc.getURL())
    if (process.env.TINKR_PERM_LOG) fs.appendFileSync(process.env.TINKR_PERM_LOG, `request ${permission} ${origin} (${details?.requestingUrl})\n`)
    cb(permits(permission, origin, DEV_ORIGIN))
  })
  ses.setPermissionCheckHandler((_wc, permission, origin) => { if (process.env.TINKR_PERM_LOG) fs.appendFileSync(process.env.TINKR_PERM_LOG, `${permission} ${origin}\n`); return permits(permission, origin, DEV_ORIGIN) })
  // `getDisplayMedia` (recording a window or screen): one source is taken as is (the system portal on Wayland has already asked), several are offered in a menu.
  ses.setDisplayMediaRequestHandler(async (_req, cb) => {
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] }).catch(() => [])
    if (sources.length <= 1) return cb(sources.length ? { video: sources[0] } : {})
    const menu = Menu.buildFromTemplate([...sources.map((s) => ({ label: s.name, click: () => cb({ video: s }) })), { type: 'separator' }, { label: 'Cancel', click: () => cb({}) }])
    menu.once('menu-will-close', () => setTimeout(() => cb({}), 200)) // a second answer is ignored once one was given
    menu.popup({ window: main?.win })
  })
  protocol.handle('tinkr-app', (req) => {
    let p = decodeURIComponent(new URL(req.url).pathname)
    if (p === '/' || !path.extname(p)) p = '/index.html'
    const file = path.join(UI, p)
    if (!scope.inside(UI, file)) return new Response('bad path', { status: 400 })
    return net.fetch(pathToFileURL(file).toString())
  })
  protocol.handle('tinkr-plugin', (req) => serve(path.join(CFG, 'plugins'), path.join(CFG, 'themes'), req.url))
  ipcMain.handle('tk:invoke', async (e, cmd, json, bytes, headers) => {
    // Only the app's own top page may ask: not a frame inside it, and not another window (a popup the Browser panel opened).
    const from = e.senderFrame
    if (!main || e.sender !== main.win.webContents || !from || from.parent) return { e: 'not allowed from here' }
    const fn = commands[cmd]
    if (!fn) { unknown.set(cmd, (unknown.get(cmd) ?? 0) + 1); return { v: null } }
    // The answer travels in an envelope: a rejected `invoke` would be logged by Electron as an error each time, and these are ordinary
    // (a file that isn't there). The page's shim (preload.cjs) turns `{ e }` back into a rejection with the plain message.
    try { return { v: await fn(json ? JSON.parse(json) : {}, bytes, headers) } }
    catch (e) { return { e: typeof e === 'string' ? e : e && e.message ? e.message : String(e) } }
  })
  main = createWindow({
    preload: path.join(__dirname, 'preload.cjs'), stateFile: path.join(APP_CFG, 'window-state.json'),
    url: process.env.TINKR_DEV_URL || 'tinkr-app://localhost/index.html', noFocus: !!process.env.TINKR_NO_FOCUS, devtools: !!process.env.TINKR_DEVTOOLS, opaque: windowIsOpaque(process.platform, process.env),
  })
  // A page that starts loading (a reload) knows nothing of the programs plugins in the last one spawned, so nothing could stop them later: stop them now.
  main.win.webContents.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) void programJobs.stopAll() })
  // macOS: the login shell's PATH, for everything Tinkr starts (programs, terminals, the sidecar), before the sidecar does.
  const shellPath = process.platform === 'darwin' ? loginShellPath(process.env.SHELL || '/bin/zsh') : Promise.resolve(null)
  shellPath.then((login) => { if (login) process.env.PATH = mergePaths(login, process.env.PATH || '') }).finally(() => sidecar.start())
  if (process.env.TINKR_UNKNOWN_LOG) setInterval(() => fs.writeFileSync(process.env.TINKR_UNKNOWN_LOG, JSON.stringify([...unknown])), 2000)
})
app.on('second-instance', () => { const w = main?.win; if (w) { if (w.isMinimized()) w.restore(); w.focus() } })
let quitting = false
app.on('before-quit', (e) => {
  // Spawned programs get half a second to end on their own, then are killed; quitting carries on once they have.
  if (!quitting && programJobs.count() > 0) { e.preventDefault(); quitting = true; programJobs.stopAll(500).finally(() => app.quit()); return }
  pointer.releaseAll(); browser.close(); sidecar.stop(); terminals.stopAll(); fsHost.closeAll()
})
app.on('window-all-closed', () => app.quit())
