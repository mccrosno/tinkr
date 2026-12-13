// The Browser panel's view (port of src-tauri/src/browser.rs): a `WebContentsView` above Tinkr's page, with its own
// cookies, only web addresses, no permissions, no downloads. The helpers up top are plain functions (test/browser.test.ts);
// `createBrowser` is the part that needs Electron, which it is handed rather than requires, so the tests can fake it.

/** The only addresses the view may load. Everything else is refused, however it was asked for. */
function allowed(url) {
  if (url === 'about:blank') return true
  try { const p = new URL(url).protocol; return p === 'http:' || p === 'https:' } catch { return false }
}

const NAMED = {
  Backspace: 0x08, Tab: 0x09, Enter: 0x0d, Escape: 0x1b, ' ': 0x20, PageUp: 0x21, PageDown: 0x22, End: 0x23, Home: 0x24,
  ArrowLeft: 0x25, ArrowUp: 0x26, ArrowRight: 0x27, ArrowDown: 0x28, Insert: 0x2d, Delete: 0x2e,
}
// Punctuation is named by the physical key (`code`), as Rust's GDK names were: a shifted `;` is `:` in `key`.
const PUNCTUATION = {
  Semicolon: 0xba, Equal: 0xbb, Comma: 0xbc, Minus: 0xbd, Period: 0xbe, Slash: 0xbf, Backquote: 0xc0,
  BracketLeft: 0xdb, Backslash: 0xdc, BracketRight: 0xdd, Quote: 0xde,
}

/** A key of a DOM keyboard event (`key`, `code`) as the Windows virtual key code the page's chords use; null if it has none. */
function keyCode(key, code = '') {
  if (/^[a-zA-Z0-9]$/.test(key)) return key.toUpperCase().charCodeAt(0)
  const f = /^F([0-9]{1,2})$/.exec(key)
  if (f && Number(f[1]) >= 1 && Number(f[1]) <= 24) return 0x6f + Number(f[1])
  if (key === 'Unidentified' && code in PUNCTUATION) return PUNCTUATION[code]
  if (code in PUNCTUATION) return PUNCTUATION[code]
  return NAMED[key] ?? null
}

/** The shortcuts the page asked to keep, as a lookup. */
function claims(chords, c) {
  return chords.some((k) => k.key === c.key && k.ctrl === c.ctrl && k.shift === c.shift && k.alt === c.alt)
}

const ALLOWED_DEVTOOLS = [
  'Runtime.evaluate', 'Input.dispatchMouseEvent', 'Input.dispatchKeyEvent', 'Input.insertText', 'Runtime.callFunctionOn',
  'DOM.enable', 'DOM.disable', 'DOM.resolveNode', 'Overlay.enable', 'Overlay.disable', 'Overlay.setInspectMode',
]
// What the engine sends on, so a page can't make them: console messages, uncaught errors, failed requests, and the two that end picking an element.
const FORWARDED = ['Runtime.consoleAPICalled', 'Runtime.exceptionThrown', 'Log.entryAdded', 'Overlay.inspectNodeRequested', 'Overlay.inspectModeCanceled']
const LONGEST_MESSAGE = 64 * 1024

/** One engine event as the page's `devtools` event, or null when it isn't one to pass on or is too long. */
function devtoolsEvent(method, params) {
  if (!FORWARDED.includes(method)) return null
  const text = JSON.stringify(params ?? {})
  return text.length <= LONGEST_MESSAGE ? { type: 'devtools', method, params: text } : null
}

// The address, title and visible text. The script is fixed here: there is deliberately no command that runs a script from the page.
const READ_PAGE = `(() => {
  const text = (document.body && document.body.innerText) || '';
  return { url: location.href, title: document.title.slice(0, 500), text: text.slice(0, 60000), length: text.length };
})()`

const withLimit = (promise, ms, what) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(`${what} didn't answer in time.`), ms)
  promise.then((v) => { clearTimeout(t); resolve(v) }, (e) => { clearTimeout(t); reject(typeof e === 'string' ? e : e?.message ?? String(e)) })
})

/**
 * `electron`: { WebContentsView, session, screen }. `getWindow()` is the main window, `emit(payload)` sends a
 * `browser://event` to the page. `partition` is the name of the view's own cookie store.
 */
function createBrowser({ electron, getWindow, emit, partition = 'persist:tinkr-browser' }) {
  const { WebContentsView, session, screen } = electron
  let view = null
  let chords = []
  let consoleOn = false
  let holesHide = false
  let last = null // { bounds, visible }
  let sessionReady = false

  const need = () => { if (!view || view.webContents.isDestroyed()) throw 'The browser isn\'t open.'; return view }
  const scaleOf = () => { const w = getWindow(); return w ? screen.getDisplayMatching(w.getBounds()).scaleFactor || 1 : 1 }
  // The page works in physical pixels; Electron's bounds are in device-independent ones.
  const rectOf = (b) => { const s = scaleOf(); return { x: Math.round(b.x / s), y: Math.round(b.y / s), width: Math.max(1, Math.round(b.width / s)), height: Math.max(1, Math.round(b.height / s)) } }

  function history(wc) { emit({ type: 'history', canBack: wc.navigationHistory.canGoBack(), canForward: wc.navigationHistory.canGoForward() }) }

  function prepareSession() {
    if (sessionReady) return
    sessionReady = true
    const ses = session.fromPartition(partition)
    ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false)) // no camera, location, notifications...
    ses.setPermissionCheckHandler(() => false)
    ses.on('will-download', (e, item) => { e.preventDefault(); emit({ type: 'download', url: item.getURL() }) }) // cancelled, and told
  }

  function build(url, bounds) {
    prepareSession()
    const v = new WebContentsView({ webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: true } })
    const wc = v.webContents
    v.setBackgroundColor('#ffffff')
    const refuse = (e, to) => { if (!allowed(to)) { e.preventDefault(); emit({ type: 'external', url: to }); return true } return false }
    wc.on('will-navigate', (e, to) => { if (!refuse(e, to)) emit({ type: 'loading', loading: true }) })
    wc.on('will-redirect', (e, to) => { refuse(e, to) })
    wc.setWindowOpenHandler(({ url: to, features }) => {
      if (!allowed(to)) { emit({ type: 'external', url: to }); return { action: 'deny' } }
      // A window with a size is a popup, such as a sign-in, which needs to stay connected to the page that opened it.
      if (/\b(width|height)=/.test(features || '')) return { action: 'allow' }
      wc.loadURL(to).catch(() => {}) // any other "new window" loads here, as there are no tabs yet
      return { action: 'deny' }
    })
    wc.on('page-title-updated', (_e, title) => emit({ type: 'title', title }))
    wc.on('did-start-loading', () => emit({ type: 'loading', loading: true }))
    wc.on('did-stop-loading', () => { emit({ type: 'url', url: wc.getURL() }); emit({ type: 'loading', loading: false }); history(wc) })
    wc.on('did-navigate', (_e, to) => { emit({ type: 'url', url: to }); history(wc) })
    wc.on('did-navigate-in-page', (_e, to) => { emit({ type: 'url', url: to }); history(wc) })
    wc.on('focus', () => emit({ type: 'focus', focused: true }))
    wc.on('blur', () => emit({ type: 'focus', focused: false }))
    wc.on('render-process-gone', () => emit({ type: 'crashed' }))
    // Tinkr's own shortcuts are taken from the page while it has the keyboard, and told to Tinkr instead.
    wc.on('before-input-event', (e, input) => {
      if (input.type !== 'keyDown') return
      const key = keyCode(input.key, input.code)
      if (key === null) return
      const chord = { key, ctrl: !!input.control, shift: !!input.shift, alt: !!input.alt }
      if (!claims(chords, chord)) return
      e.preventDefault()
      emit({ type: 'key', ...chord })
    })
    wc.debugger.on('message', (_e, method, params) => { const ev = devtoolsEvent(method, params); if (ev) emit(ev) })
    const win = getWindow()
    if (!win) throw "Tinkr's window is gone."
    win.contentView.addChildView(v)
    v.setBounds(rectOf(bounds))
    wc.loadURL(url).catch(() => {}) // a failed load is shown by the page itself; the rejection is only for aborted navigations
    return v
  }

  const attach = () => { const wc = need().webContents; if (!wc.debugger.isAttached()) wc.debugger.attach('1.3'); return wc.debugger }

  return {
    supported: () => true,
    open(url, bounds) {
      if (!allowed(url)) throw 'Only web addresses can be opened.'
      if (view && !view.webContents.isDestroyed()) { view.setBounds(rectOf(bounds)); view.webContents.loadURL(url).catch(() => {}); return }
      view = build(url, bounds)
      last = { bounds, visible: true }
    },
    // Holes can't be cut out of a WebContentsView, so anything in the way hides the whole view (as on Linux with the Rust core).
    place(bounds, holes, visible) {
      if (!view || view.webContents.isDestroyed()) return
      holesHide = holes.length > 0
      last = { bounds, visible }
      view.setBounds(rectOf(bounds))
      view.setVisible(visible && !holesHide)
    },
    navigate(url) { if (!allowed(url)) throw 'Only web addresses can be opened.'; need().webContents.loadURL(url).catch(() => {}) },
    action(name) {
      if (name === 'unfocus') { getWindow()?.webContents.focus(); return }
      const wc = need().webContents
      switch (name) {
        case 'back': wc.navigationHistory.goBack(); break
        case 'forward': wc.navigationHistory.goForward(); break
        case 'reload': wc.reload(); break
        case 'stop': wc.stop(); break
        case 'focus': wc.focus(); break
        case 'devtools': wc.openDevTools({ mode: 'detach' }); break
        case 'clear': return session.fromPartition(partition).clearStorageData().then(() => session.fromPartition(partition).clearCache())
        default: throw `unknown browser action: ${name}`
      }
    },
    keys(list) { chords = list },
    close() {
      const v = view
      view = null
      if (!v) return
      try { getWindow()?.contentView.removeChildView(v) } catch { /* the window is closing */ }
      if (!v.webContents.isDestroyed()) { try { v.webContents.debugger.detach() } catch { /* not attached */ } v.webContents.close() }
    },
    async text() {
      const result = await withLimit(need().webContents.executeJavaScript(READ_PAGE), 10_000, 'The page') // a page stuck in a loop never answers
      return JSON.stringify(result)
    },
    async devtools(method, params) {
      if (!ALLOWED_DEVTOOLS.includes(method)) throw "That command isn't allowed."
      let parsed = {}
      try { parsed = params ? JSON.parse(params) : {} } catch { throw "The command's arguments aren't JSON." }
      const result = await withLimit(attach().sendCommand(method, parsed), 15_000, 'The browser') // a click that opens an alert() is answered only once it is closed
      return JSON.stringify(result ?? {})
    },
    async snapshot() {
      const wc = need().webContents
      const image = await withLimit(wc.capturePage(), 5_000, 'The page')
      return image.toPNG()
    },
    async consoleCapture(enabled) {
      const d = attach()
      consoleOn = enabled
      await d.sendCommand(enabled ? 'Runtime.enable' : 'Runtime.disable')
      await d.sendCommand(enabled ? 'Log.enable' : 'Log.disable')
    },
    state: () => ({ open: !!view, consoleOn, holesHide, last }),
  }
}

module.exports = { allowed, keyCode, claims, devtoolsEvent, createBrowser, ALLOWED_DEVTOOLS, FORWARDED, LONGEST_MESSAGE }
