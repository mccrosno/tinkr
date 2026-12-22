// Tinkr's shell in Electron. This file only wires the pieces in src/ together: the `tinkr-app` and `tinkr-plugin` schemes,
// the window, and the commands the page can ask for. Those are `createHandlers` (src/handlers.cjs, written against
// shared/host.ts) behind the `host:invoke` message of the page's `window.tinkrHost` (preload.cjs).
//
//   TINKR_CONFIG_DIR=<dir> [TINKR_UI=<dist folder>] [TINKR_DEV_URL=http://localhost:1420] electron .
const electron = require('electron')
const { app, ipcMain, protocol, net, screen, session, desktopCapturer, Menu } = electron
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { pathToFileURL } = require('node:url')
const { serve } = require('./src/pluginScheme.cjs')
const { isolated } = require('./src/isolation.cjs')
const { createScope } = require('./src/scope.cjs')
const { createFsHost } = require('./src/fsHost.cjs')
const { createTerminals } = require('./src/pty.cjs')
const { createSidecar } = require('./src/sidecar.cjs')
const { createProgramJobs } = require('./src/programJobs.cjs')
const { loginShellPath, mergePaths } = require('./src/hostEnv.cjs')
const { createConfig } = require('./src/config.cjs')
const { createWindow } = require('./src/window.cjs')
const { createBrowser } = require('./src/browser.cjs')
const { createMapTiles } = require('./src/mapTiles.cjs')
const { createPointer } = require('./src/pointer.cjs')
const { createHandlers } = require('./src/handlers.cjs')
const { permits, originOf, windowSurface } = require('./src/effects.cjs')

// `electron .` from a checkout sets `defaultApp`; an installed build does not. (`app.isPackaged` is not used: it was true for a checkout here.)
const installed = !process.defaultApp
const REPO = path.resolve(__dirname, '..')
const CFG = process.env.TINKR_CONFIG_DIR || path.join(os.homedir(), '.config', 'tinkr')
const UI = process.env.TINKR_UI || (installed ? path.join(process.resourcesPath, 'ui') : path.join(REPO, 'dist'))
// The language servers inside Tinkr (electron/lsp): a checkout has them in its node_modules, the installer puts them in resources/lsp.
const LSP = process.env.TINKR_LSP || (installed ? path.join(process.resourcesPath, 'lsp') : path.join(__dirname, 'lsp', 'node_modules'))
const APP_CFG = path.join(CFG, '.app') // where config.json and the window state live
for (const d of [path.join(CFG, 'plugins'), path.join(CFG, 'themes'), APP_CFG]) fs.mkdirSync(d, { recursive: true })
// An installed copy runs the compiled sidecar that the installer puts beside the app; a checkout runs its source with `bun`.
if (installed && !process.env.TINKR_SIDECAR_EXE) process.env.TINKR_SIDECAR_EXE = path.join(process.resourcesPath, process.platform === 'win32' ? 'tinkr-sidecar.exe' : 'tinkr-sidecar')
app.setPath('userData', path.join(CFG, '.electron')) // its own Chromium profile: a run never touches another copy's cookies and cache

// Schemes are declared before `ready`. "standard + secure" gives them an origin like https; "corsEnabled" lets the app page import() plugin modules.
const PRIVILEGES = { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
protocol.registerSchemesAsPrivileged([{ scheme: 'tinkr-app', privileges: PRIVILEGES }, { scheme: 'tinkr-plugin', privileges: PRIVILEGES }])

// One running copy, since two would overwrite each other's settings. Not when run from a checkout (like debug builds today), so a development copy can start beside an installed one.
// A window covered by another one, or minimized, is not told to stop drawing: pages in chats' browsers keep running and
// can be pictured and recorded while the user works in other programs.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
if ((installed || process.env.TINKR_SINGLE === '1') && !app.requestSingleInstanceLock()) app.exit(0)

let main = null // { win, state }
const windowState = { closeHandler: false, destroying: false } // shared with the window (window.cjs) and the window commands (handlers.cjs)
const win = () => { if (!main || main.win.isDestroyed()) throw "Tinkr's window is gone."; return main.win }
// What reaches the page (see the preload): a named event, or one message of a stream the page started.
const push = (kind, a, b, c) => { const w = main?.win; if (w && !w.isDestroyed()) w.webContents.send('tk:push', kind, a, b, c) }
const emit = (event, payload) => push('event', event, payload)
const stream = (id, index, message) => push('stream', id, index, message)

const scope = createScope([CFG])
const fsHost = createFsHost(scope, stream)
const terminals = createTerminals(stream)
const sidecar = createSidecar({ repoRoot: REPO, env: { ...process.env, TINKR_CONFIG_DIR: CFG }, emit })
const config = createConfig(APP_CFG)
const programJobs = createProgramJobs({ send: stream, group: process.platform === 'win32' ? require('./src/jobWin32.cjs') : null })
const browser = createBrowser({ electron, getWindow: () => main?.win, emit: (payload) => emit('browser.event', payload) })
const mapTile = createMapTiles({ cacheDir: path.join(CFG, '.cache', 'map-tiles') })
// The Win32 calls are loaded only on Windows (koffi is a native module); elsewhere holding the pointer is "not supported".
const pointer = createPointer({
  win32: process.platform === 'win32' ? require('./src/pointerWin32.cjs') : null,
  hwndOf: () => { const b = win().getNativeWindowHandle(); return Number(b.length >= 8 ? b.readBigUInt64LE(0) : b.readUInt32LE(0)) },
})

const surface = windowSurface(process.platform, process.env, os.release())
const handlers = createHandlers({ configDir: CFG, lspDir: LSP, scope, fsHost, terminals, sidecar, config, programJobs, browser, mapTile, pointer, stream, win, windowState, electron, platform: process.platform, surfaceColor: surface.backgroundColor })

/** The text the page shows for a failure: a thrown string as it is, else the error's message. */
const reason = (e) => (typeof e === 'string' ? e : e && e.message ? e.message : String(e))
/** Only the app's own top page may ask: not a frame inside it, and not another window (a popup the Browser panel opened). */
const fromApp = (e) => !!main && e.sender === main.win.webContents && !!e.senderFrame && !e.senderFrame.parent

app.whenReady().then(() => {
  // The app's page may use notifications, sharing a window or screen, and the clipboard; no page may use anything else.
  const ses = session.defaultSession
  const DEV_ORIGIN = process.env.TINKR_DEV_URL ? new URL(process.env.TINKR_DEV_URL).origin : null
    ses.setPermissionRequestHandler((wc, permission, cb, details) => {
    // Some requests (the clipboard's) carry no `requestingUrl`: the page that asked is the one the request came from.
    const origin = originOf(details?.requestingUrl || wc.getURL())
    if (process.env.TINKR_PERM_LOG) fs.appendFileSync(process.env.TINKR_PERM_LOG, `request ${permission} ${origin} (${details?.requestingUrl})\n`)
    cb(permits(permission, origin, DEV_ORIGIN, details))
  })
  ses.setPermissionCheckHandler((_wc, permission, origin, details) => { if (process.env.TINKR_PERM_LOG) fs.appendFileSync(process.env.TINKR_PERM_LOG, `${permission} ${origin}\n`); return permits(permission, origin, DEV_ORIGIN, details) })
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
    return net.fetch(pathToFileURL(file).toString()).then(isolated)
  })
  protocol.handle('tinkr-plugin', (req) => serve(path.join(CFG, 'plugins'), path.join(CFG, 'themes'), req.url))
  // The answer travels in an envelope, `{ v }` or `{ e }`: a rejected `invoke` would be logged by Electron as an error each time, and
  // these are ordinary (a file that isn't there). The page turns `{ e }` back into a rejection with the plain message.
  ipcMain.handle('host:invoke', async (e, name, args) => {
    if (!fromApp(e)) return { e: 'not allowed from here' }
    if (typeof name !== 'string' || !Object.hasOwn(handlers, name)) return { e: `unknown host command: ${String(name)}` }
    try { return { v: await handlers[name](args ?? undefined) } }
    catch (err) { return { e: reason(err) } }
  })
  main = createWindow({
    state: windowState, emit,
    preload: path.join(__dirname, 'preload.cjs'), stateFile: path.join(APP_CFG, 'window-state.json'),
    url: process.env.TINKR_DEV_URL || 'tinkr-app://localhost/index.html', noFocus: !!process.env.TINKR_NO_FOCUS, devtools: !!process.env.TINKR_DEVTOOLS, surface,
  })
  // The Browser panel's page is a <webview> the page draws; this adopts it and locks it down (src/browser.cjs).
  browser.watch(main.win.webContents)
  // A page that starts loading (a reload) knows nothing of the programs plugins in the last one spawned, so nothing could stop them later: stop them now.
  main.win.webContents.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) void programJobs.stopAll() })
  // macOS: the login shell's PATH, for everything Tinkr starts (programs, terminals, the sidecar), before the sidecar does.
  const shellPath = process.platform === 'darwin' ? loginShellPath(process.env.SHELL || '/bin/zsh') : Promise.resolve(null)
  shellPath.then((login) => { if (login) process.env.PATH = mergePaths(login, process.env.PATH || '') }).finally(() => sidecar.start())
})
app.on('second-instance', () => { const w = main?.win; if (w) { if (w.isMinimized()) w.restore(); w.focus() } })
let quitting = false
app.on('before-quit', (e) => {
  // Spawned programs get half a second to end on their own, then are killed; quitting carries on once they have.
  if (!quitting && programJobs.count() > 0) { e.preventDefault(); quitting = true; programJobs.stopAll(500).finally(() => app.quit()); return }
  pointer.releaseAll(); browser.close(); sidecar.stop(); terminals.stopAll(); fsHost.closeAll()
})
app.on('window-all-closed', () => app.quit())
