// The main window: frameless and transparent (the compositor or OS blurs behind it), where it was last, and
// a close that waits for the page when the page asked to confirm it (`onCloseRequested`).
const { BrowserWindow, screen } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

// Tauri's injected script drags `data-tauri-drag-region`; Electron wants CSS for the same.
const DRAG_CSS = '[data-tauri-drag-region]{-webkit-app-region:drag}[data-tauri-drag-region] :is(button,input,a,select,textarea,[role=button]){-webkit-app-region:no-drag}'

function createWindow({ preload, stateFile, url, noFocus, devtools }) {
  let saved = {}
  try { saved = JSON.parse(fs.readFileSync(stateFile, 'utf8')) } catch { /* first run */ }
  // A remembered position on a monitor that is gone would put the window off screen: keep it only if it still touches a display.
  const visible = saved.x !== undefined && screen.getAllDisplays().some((d) => saved.x < d.bounds.x + d.bounds.width && saved.x + saved.width > d.bounds.x && saved.y < d.bounds.y + d.bounds.height && saved.y + saved.height > d.bounds.y)
  const win = new BrowserWindow({
    width: saved.width ?? 1100, height: saved.height ?? 760, ...(visible ? { x: saved.x, y: saved.y } : {}), minWidth: 480, minHeight: 360,
    frame: false, transparent: true, backgroundColor: '#00000000', show: false,
    webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false },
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
module.exports = { createWindow }
