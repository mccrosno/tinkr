// @ts-check
// Every command the page can ask the main process for, written against the contract in shared/host.ts. `HostHandlers` makes
// the TypeScript check (`electron/tsconfig.json`, in `bun run typecheck`) fail if a command is missing, extra, or takes or
// answers with the wrong shape. Each handler validates its own arguments; a thrown string is what the page shows.
//
// What a handler needs from the running app comes in as `deps`, so the table can be built and tested without Electron.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const dialogs = require('./dialogs.cjs')
const { isDir } = require('./config.cjs')
const { readDataFile, newExport } = require('./files.cjs')
const { createOpenDocument } = require('./documents.cjs')
const { runProgram } = require('./programs.cjs')
const { iconSide, rgbaToBgra, rawFrame } = require('./images.cjs')
const { captureRect } = require('./captureRect.cjs')
const { materialOf, themeSource } = require('./effects.cjs')

/** @typedef {import('../../shared/host').HostHandlers} HostHandlers */

/**
 * @typedef {object} HandlerDeps
 * @property {string} configDir  `~/.config/tinkr` (or TINKR_CONFIG_DIR)
 * @property {string} [lspDir]  where the bundled language servers are (`electron/lsp/node_modules` in a checkout, `resources/lsp` installed)
 * @property {ReturnType<typeof import('./scope.cjs').createScope>} scope
 * @property {ReturnType<typeof import('./fsHost.cjs').createFsHost>} fsHost
 * @property {ReturnType<typeof import('./pty.cjs').createTerminals>} terminals
 * @property {ReturnType<typeof import('./sidecar.cjs').createSidecar>} sidecar
 * @property {ReturnType<typeof import('./config.cjs').createConfig>} config
 * @property {ReturnType<typeof import('./programJobs.cjs').createProgramJobs>} programJobs
 * @property {ReturnType<typeof import('./browser.cjs').createBrowser>} browser
 * @property {(request: { address: string, z: number, x: number, y: number }) => Promise<Uint8Array>} mapTile
 * @property {ReturnType<typeof import('./pointer.cjs').createPointer>} pointer
 * @property {(stream: number, index: number, message: unknown) => void} stream  push one message of a stream to the page
 * @property {() => import('electron').BrowserWindow} win  the main window (throws if it is gone)
 * @property {{ closeHandler: boolean, destroying: boolean }} windowState
 * @property {Pick<typeof import('electron'), 'app' | 'dialog' | 'shell' | 'nativeTheme' | 'nativeImage'>} electron
 * @property {string} platform
 * @property {string} surfaceColor  the main window's own background color (`windowSurface`, effects.cjs)
 */

/**
 * @param {HandlerDeps} d
 * @returns {HostHandlers}
 */
function createHandlers(d) {
  const { scope, fsHost, config, browser, pointer, terminals, programJobs } = d
  const { app, dialog, shell, nativeTheme, nativeImage } = d.electron
  let pointerIndex = 0 // numbers the pointer stream's messages, which are in order

  /** The window, if it is showing (a minimized or hidden one isn't painted, so nothing can be captured). */
  const showing = () => {
    const w = d.win()
    if (w.isDestroyed() || w.isMinimized() || !w.isVisible()) throw "Tinkr's window is minimized or hidden, so there is nothing to capture."
    return w
  }

  /** A picture of the window's page. */
  const grab = async () => showing().webContents.capturePage()

  const openDocument = createOpenDocument({ scope, projectsDir: path.join(d.configDir, 'chat-projects'), open: (/** @type {string} */ file) => shell.openPath(file) })

  return {
    // The agent sidecar
    'sidecar.send': ({ line }) => d.sidecar.send(line),
    'sidecar.pid': () => d.sidecar.pid(),
    'sidecar.restart': () => d.sidecar.start() ?? null,

    // Config and which folders the page may use
    'config.get': () => config.get(),
    'project.open': ({ path: p }) => {
      if (!isDir(p)) throw `not a folder: ${p}`
      scope.allowDir(p)
      config.remember(p)
      return p
    },
    'project.close': () => config.forget(),
    'app.pluginsDir': () => path.join(d.configDir, 'plugins'),
    'app.lspDir': () => (d.lspDir && fs.existsSync(path.join(d.lspDir, 'typescript-language-server')) ? d.lspDir : null),

    'fs.allowFile': ({ path: p }) => scope.allowFile(p),
    'fs.allowFolder': ({ path: p, create }) => {
      if (create) fs.mkdirSync(p, { recursive: true })
      scope.allowDir(p)
    },
    'fs.pathInfo': ({ path: p }) => {
      try {
        const s = fs.statSync(p)
        return { isDirectory: s.isDirectory(), isFile: s.isFile(), size: s.size }
      } catch {
        return null
      }
    },
    'fs.folderExists': ({ path: p }) => isDir(p),
    'document.open': ({ path: p, folder }) => openDocument({ path: p, folder }),
    'data.readFile': ({ folder, file }) => readDataFile(scope, folder, file),
    'export.newZip': ({ path: p }) => newExport(scope, p),

    // Files, behind the scope
    'fs.exists': ({ path: p }) => fsHost.exists(p),
    'fs.readDir': ({ path: p }) => fsHost.readDir(p),
    'fs.readFile': ({ path: p }) => fsHost.read(p),
    'fs.readText': ({ path: p }) => fsHost.read(p).toString('utf8'),
    'fs.stat': ({ path: p }) => {
      const s = fsHost.stat(p)
      return { isFile: s.isFile, isDirectory: s.isDirectory, isSymlink: s.isSymlink, size: s.size, mtime: s.mtime ?? null }
    },
    'fs.mkdir': ({ path: p, recursive }) => fsHost.mkdir(p, recursive),
    'fs.remove': ({ path: p, recursive }) => fsHost.remove(p, recursive),
    'fs.rename': ({ from, to }) => fsHost.rename(from, to),
    'fs.writeFile': ({ path: p, data, createNew }) => fsHost.write(p, typeof data === 'string' ? Buffer.from(data, 'utf8') : data, { createNew }),
    'fs.watch': ({ paths, recursive, stream, skip }) => fsHost.watch(paths, recursive, stream, skip),
    'fs.unwatch': ({ id }) => fsHost.close(id),

    // Programs for plugins
    'program.run': (request) => runProgram(request),
    'program.spawn': async ({ stream, ...request }) => {
      const job = await programJobs.spawn({ ...request, channel: stream })
      return { id: job.id, pid: job.pid ?? null }
    },
    'program.cancel': ({ id }) => programJobs.cancel(id),
    'program.write': ({ id, data }) => programJobs.write(id, data),
    'program.closeStdin': ({ id }) => programJobs.closeStdin(id),

    // Terminals
    'pty.spawn': async (a) => {
      const t = await terminals.spawn(a)
      return { id: t.id, pid: t.pid ?? null, shellName: t.shellName }
    },
    'pty.write': ({ id, data }) => terminals.write(id, data),
    'pty.resize': ({ id, cols, rows }) => terminals.resize(id, cols, rows),
    'pty.kill': ({ id }) => terminals.kill(id),

    // The Browser panel's view
    'browser.supported': () => browser.supported(),
    'browser.open': ({ url, chat }) => browser.open(url, chat),
    'browser.close': (a) => browser.close(a?.chat),
    'browser.navigate': ({ url, chat }) => browser.navigate(url, chat),
    'browser.action': ({ action, chat }) => browser.action(action, chat),
    'browser.keys': ({ chords }) => browser.keys(chords),
    'browser.consoleCapture': ({ enabled, chat }) => browser.consoleCapture(enabled, chat),
    'browser.screencast': ({ on, chat }) => browser.screencast(on, chat),
    'browser.text': (a) => browser.text(a?.chat),
    'browser.snapshot': (a) => browser.snapshot(a?.chat),
    'browser.devtools': async ({ method, params, chat }) => JSON.parse(await browser.devtools(method, JSON.stringify(params), chat)),

    // The mouse pointer
    'pointer.supported': () => pointer.supported(),
    'pointer.hold': ({ area, scale, stream }) => pointer.hold({ area, scale, events: (/** @type {unknown} */ message) => d.stream(stream, pointerIndex++, message) }),
    'pointer.area': (a) => pointer.area(a),
    'pointer.alive': (a) => pointer.alive(a),
    'pointer.release': (a) => pointer.release(a),
    'pointer.move': (a) => pointer.move(a),

    'map.tile': (a) => d.mapTile(a),

    // The window
    'window.capturePng': async () => (await grab()).toPNG(),
    'window.captureRect': async (rect) => captureRect(showing().webContents, rect),
    'window.captureFrame': async () => {
      const image = await grab()
      const { width, height } = image.getSize()
      return rawFrame(width, height, image.toBitmap())
    },
    'window.setIcon': ({ small, big }) => {
      iconSide(small) // each is checked: a square RGBA picture of a believable size
      const side = iconSide(big)
      d.win().setIcon(nativeImage.createFromBitmap(rgbaToBgra(big), { width: side, height: side }))
    },
    'window.minimize': () => d.win().minimize(),
    'window.toggleMaximize': () => {
      const w = d.win()
      if (w.isMaximized()) w.unmaximize()
      else w.maximize()
    },
    'window.close': () => d.win().close(),
    'window.destroy': () => {
      d.windowState.destroying = true
      d.win().close()
    },
    'window.isMaximized': () => d.win().isMaximized(),
    // Windows 11 materials. Elsewhere the compositor blurs behind a transparent window by itself.
    'window.setBackdrop': ({ backdrop }) => {
      if (d.platform !== 'win32') return
      const material = materialOf({ effects: [backdrop] })
      d.win().setBackgroundMaterial(material)
      // Taking the material off leaves the window's own color white.
      if (material === 'none') d.win().setBackgroundColor(d.surfaceColor)
    },
    'window.setTheme': ({ theme }) => {
      nativeTheme.themeSource = themeSource(theme)
    },
    'window.setCloseGuard': ({ enabled }) => {
      d.windowState.closeHandler = enabled
    },

    // The system's dialogs and programs
    'dialog.message': (a) => dialogs.message((options) => dialog.showMessageBox(d.win(), options), a),
    'dialog.ask': async ({ message, title, kind, okLabel, cancelLabel }) => {
      const r = await dialog.showMessageBox(d.win(), { message, title, type: kind ?? 'none', buttons: [cancelLabel ?? 'Cancel', okLabel ?? 'OK'], cancelId: 0, defaultId: 1 })
      return r.response === 1
    },
    // As the Tauri dialog plugin did, a file the user picks can be read and written from then on.
    'dialog.open': async ({ directory, multiple, title, defaultPath, filters }) => {
      const r = await dialog.showOpenDialog(d.win(), { title, defaultPath, filters, properties: [directory ? 'openDirectory' : 'openFile', ...(multiple ? /** @type {const} */ (['multiSelections']) : [])] })
      if (r.canceled) return null
      if (!directory) for (const f of r.filePaths) scope.allowFile(f)
      return multiple ? r.filePaths : (r.filePaths[0] ?? null)
    },
    'dialog.save': async ({ title, defaultPath, filters }) => {
      const r = await dialog.showSaveDialog(d.win(), { title, defaultPath, filters })
      if (r.canceled || !r.filePath) return null
      scope.allowFile(r.filePath)
      return r.filePath
    },
    'shell.openUrl': async ({ url }) => {
      if (!/^(https?|mailto):/i.test(url)) throw `not an address Tinkr opens: ${url}`
      await shell.openExternal(url)
    },
    'shell.reveal': ({ paths }) => {
      for (const p of paths) shell.showItemInFolder(p)
    },
    'path.home': () => os.homedir(),
    'path.downloads': () => app.getPath('downloads'),
  }
}

module.exports = { createHandlers }
