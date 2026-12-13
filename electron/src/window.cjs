// The main window: frameless and transparent (the compositor or OS blurs behind it), where it was last, and
// a close that waits for the page when the page asked to confirm it (`onCloseRequested`).
const { BrowserWindow, screen } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

// Tauri's injected script drags `data-tauri-drag-region`; Electron wants CSS for the same. Where the title bar has no such attribute (Windows,
// which asks `start_window_drag` instead), the title bar itself is the handle. Anything that can be clicked is not.
const DRAGGABLE = '[data-tauri-drag-region],[data-tk-part="titlebar"]'
const DRAG_CSS = `${DRAGGABLE}{-webkit-app-region:drag}:is(${DRAGGABLE}) :is(button,input,a,select,textarea,[role=button],[data-tk-nodrag]){-webkit-app-region:no-drag}`

/**
 * Is the window solid rather than see-through? On Linux it is, unless TINKR_TRANSPARENT=1: a see-through window goes fullscreen with an
 * alpha surface, which turned the monitors off and on for a moment on Hyprland with an NVIDIA card (the Tauri window did not). Elsewhere it is
 * see-through (the compositor or the system blurs behind it), unless TINKR_OPAQUE=1.
 */
function windowIsOpaque(platform, env) {
  return platform === 'linux' ? env.TINKR_TRANSPARENT !== '1' : env.TINKR_OPAQUE === '1'
}

function createWindow({ preload, stateFile, url, noFocus, devtools, opaque }) {
  let saved = {}
  try { saved = JSON.parse(fs.readFileSync(stateFile, 'utf8')) } catch { /* first run */ }
  // A remembered position on a monitor that is gone would put the window off screen: keep it only if it still touches a display.
  const visible = saved.x !== undefined && screen.getAllDisplays().some((d) => saved.x < d.bounds.x + d.bounds.width && saved.x + saved.width > d.bounds.x && saved.y < d.bounds.y + d.bounds.height && saved.y + saved.height > d.bounds.y)
  const win = new BrowserWindow({
    width: saved.width ?? 1100, height: saved.height ?? 760, ...(visible ? { x: saved.x, y: saved.y } : {}), minWidth: 480, minHeight: 360,
    frame: false, transparent: !opaque, backgroundColor: opaque ? '#000000' : '#00000000', show: false,
    // `nodeIntegrationInSubFrames` only makes the preload run in frames too, where it does nothing but the sandbox rule (preload.cjs)
    webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false, nodeIntegrationInSubFrames: true },
  })
  if (saved.maximized) win.maximize()
  const state = { closeHandler: false, destroying: false }
  win.once('ready-to-show', () => (noFocus ? win.showInactive() : win.show()))
  win.webContents.on('did-finish-load', () => win.webContents.insertCSS(DRAG_CSS))
  const remember = () => {
    if (win.isDestroyed()) return
    const b = win.getNormalBounds()
    try { fs.mkdirSync(path.dirname(stateFile), { recursive: true }); fs.writeFileSync(stateFile, JSON.stringify({ ...b, maximized: win.isMaximized() })) } catch { /* not worth failing for */ }
  }
  let timer = null
  for (const e of ['resize', 'move']) win.on(e, () => { clearTimeout(timer); timer = setTimeout(remember, 400) })
  win.on('close', (e) => {
    remember()
    if (state.closeHandler && !state.destroying) { e.preventDefault(); win.webContents.send('tk:push', 'event', 'tauri://close-requested', null) }
  })
  win.loadURL(url)
  if (devtools) win.webContents.openDevTools({ mode: 'detach' })
  return { win, state }
}
module.exports = { createWindow, windowIsOpaque }
