// The Browser panel's page: a `<webview>` that Tinkr's own page draws inside the panel, so menus, dialogs and toasts
// stack above it like anything else. It has its own cookies, only web addresses, no permissions, no downloads. This
// side adopts the guest the page attached (`watch`), locks down what it may be, and does what the panel asks of it.
// The helpers up top are plain functions (test/browser.test.ts); `createBrowser` is the part that needs Electron,
// which it is handed rather than requires, so the tests can fake it.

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
 * `electron`: { session }. `getWindow()` is the main window, `emit(payload)` sends a `browser.event` to the page.
 * `partition` is the name of the page's own cookie store.
 *
 * Every chat has its own page (its own `<webview>`, told apart by `chat`, which the page puts after the `#` of the
 * <webview>'s address). A page isn't throttled when nobody is looking at it, so a canvas or a timer keeps running
 * while its chat is in the background. Calls without a chat mean the chat named '' (the tests, and old callers).
 */
function createBrowser({ electron, getWindow, emit: send, partition = 'persist:tinkr-browser' }) {
  const { session } = electron
  const guests = new Map() // chat -> { wc, consoleOn }
  let chords = []
  let sessionReady = false
  let pending = '' // the chat of the <webview> being attached (will-attach-webview comes right before did-attach-webview)

  const need = (chat) => { const g = guests.get(chat); if (!g || g.wc.isDestroyed()) throw 'The browser isn\'t open.'; return g.wc }

  function prepareSession() {
    if (sessionReady) return
    sessionReady = true
    const ses = session.fromPartition(partition)
    ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false)) // no camera, location, notifications...
    ses.setPermissionCheckHandler(() => false)
    ses.on('will-download', (e, item) => { e.preventDefault(); send({ type: 'download', url: item.getURL(), chat: '' }) }) // cancelled, and told
  }

  const attach = (chat) => { const wc = need(chat); if (!wc.debugger.isAttached()) wc.debugger.attach('1.3'); return wc.debugger }

  /** Takes over the page the <webview> made: the same guards the native view had, on its webContents. */
  function adopt(wc, chat) {
    prepareSession()
    const emit = (payload) => send({ ...payload, chat })
    function history() { emit({ type: 'history', canBack: wc.navigationHistory.canGoBack(), canForward: wc.navigationHistory.canGoForward() }) }
    // A <webview> that was detached and drawn again is a new guest: the console capture the old one had carries over.
    const old = guests.get(chat)
    const captureAgain = !!old?.consoleOn
    guests.set(chat, { wc, consoleOn: false })
    // A chat in the background keeps its page running (canvas, timers, sound). Set here, as the preference in the
    // <webview>'s own settings left the page without frames.
    wc.setBackgroundThrottling?.(false)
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
    wc.on('did-stop-loading', () => { emit({ type: 'url', url: wc.getURL() }); emit({ type: 'loading', loading: false }); history() })
    wc.on('did-navigate', (_e, to) => { emit({ type: 'url', url: to }); history() })
    wc.on('did-navigate-in-page', (_e, to) => { emit({ type: 'url', url: to }); history() })
    wc.on('focus', () => emit({ type: 'focus', focused: true }))
    wc.on('blur', () => emit({ type: 'focus', focused: false }))
    wc.on('render-process-gone', () => emit({ type: 'crashed' }))
    wc.on('destroyed', () => { if (guests.get(chat)?.wc === wc) guests.delete(chat) })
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
    wc.debugger.on('message', (_e, method, params) => {
      // A screencast frame (recordings): taken, told it was, and passed on as a picture. Only started by `screencast`.
      if (method === 'Page.screencastFrame') {
        wc.debugger.sendCommand('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {})
        emit({ type: 'frame', data: params.data })
        return
      }
      const ev = devtoolsEvent(method, params)
      if (ev) emit(ev)
    })
    if (captureAgain) {
      const d = attach(chat)
      guests.get(chat).consoleOn = true
      Promise.all([d.sendCommand('Runtime.enable'), d.sendCommand('Log.enable')]).catch(() => { const g = guests.get(chat); if (g) g.consoleOn = false })
    }
  }

  function release(chat) {
    const g = guests.get(chat)
    guests.delete(chat)
    if (g && !g.wc.isDestroyed()) { try { g.wc.debugger.detach() } catch { /* not attached */ } }
  }

  return {
    supported: () => true,
    /**
     * Watches the window's page for the <webview>s it draws. Whatever the page asks for, a guest gets this view's
     * cookie store, no preload and no Node, and only web addresses; a plugin can't make it something else.
     * None of them is throttled while hidden: a chat in the background keeps its page running.
     */
    watch(pageContents) {
      pageContents.on('will-attach-webview', (e, preferences, params) => {
        delete preferences.preload
        delete preferences.preloadURL
        Object.assign(preferences, { nodeIntegration: false, nodeIntegrationInSubFrames: false, contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false, devTools: true })
        params.partition = partition
        params.allowpopups = 'false'
        delete params.webpreferences
        delete params.preload
        const src = String(params.src || 'about:blank')
        const hash = src.indexOf('#')
        // `about:blank#<chat>`: the part after the # is which chat's page this is.
        pending = hash >= 0 ? decodeURIComponent(src.slice(hash + 1)) : ''
        if (!allowed(hash >= 0 ? src.slice(0, hash) : src)) e.preventDefault()
      })
      pageContents.on('did-attach-webview', (_e, wc) => { adopt(wc, pending); pending = '' })
    },
    /** Loads an address in the chat's page (the page waits for its <webview> before asking). */
    open(url, chat = '') {
      if (!allowed(url)) throw 'Only web addresses can be opened.'
      need(chat).loadURL(url).catch(() => {}) // a failed load is shown by the page itself; the rejection is only for aborted navigations
    },
    navigate(url, chat = '') { if (!allowed(url)) throw 'Only web addresses can be opened.'; need(chat).loadURL(url).catch(() => {}) },
    action(name, chat = '') {
      if (name === 'unfocus') { getWindow()?.webContents.focus(); return }
      if (name === 'clear') return session.fromPartition(partition).clearStorageData().then(() => session.fromPartition(partition).clearCache())
      const wc = need(chat)
      switch (name) {
        case 'back': wc.navigationHistory.goBack(); break
        case 'forward': wc.navigationHistory.goForward(); break
        case 'reload': wc.reload(); break
        case 'stop': wc.stop(); break
        case 'focus': wc.focus(); break
        case 'devtools': wc.openDevTools({ mode: 'detach' }); break
        default: throw `unknown browser action: ${name}`
      }
    },
    keys(list) { chords = list },
    // The page takes its <webview> out; this lets go of the guest. Without a chat, of every one.
    close(chat) {
      if (chat === undefined) for (const id of [...guests.keys()]) release(id)
      else release(chat)
    },
    async text(chat = '') {
      const result = await withLimit(need(chat).executeJavaScript(READ_PAGE), 10_000, 'The page') // a page stuck in a loop never answers
      return JSON.stringify(result)
    },
    async devtools(method, params, chat = '') {
      if (!ALLOWED_DEVTOOLS.includes(method)) throw "That command isn't allowed."
      let parsed = {}
      try { parsed = params ? JSON.parse(params) : {} } catch { throw "The command's arguments aren't JSON." }
      const result = await withLimit(attach(chat).sendCommand(method, parsed), 15_000, 'The browser') // a click that opens an alert() is answered only once it is closed
      return JSON.stringify(result ?? {})
    },
    /** A picture of the page itself, which works whether or not the panel shows it. */
    async snapshot(chat = '') {
      const wc = need(chat)
      // The page draws its own picture, so this works while the window is covered or minimized and the page is out of sight
      // (capturePage needs the window on screen). A fixed command here: scripts can't ask for it.
      try {
        const shot = await withLimit(attach(chat).sendCommand('Page.captureScreenshot', { format: 'png' }), 5_000, 'The page')
        return Buffer.from(shot.data, 'base64')
      } catch {
        const image = await withLimit(wc.capturePage(), 5_000, 'The page')
        return image.toPNG()
      }
    },
    /** Starts or stops the page pushing its frames as JPEGs (`frame` events). A recording uses them instead of asking for a picture per frame, which is slow. */
    async screencast(on, chat = '') {
      const d = attach(chat)
      if (on) await d.sendCommand('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: 1920, maxHeight: 1920, everyNthFrame: 1 })
      else await d.sendCommand('Page.stopScreencast')
    },
    async consoleCapture(enabled, chat = '') {
      const d = attach(chat)
      guests.get(chat).consoleOn = enabled
      await d.sendCommand(enabled ? 'Runtime.enable' : 'Runtime.disable')
      await d.sendCommand(enabled ? 'Log.enable' : 'Log.disable')
    },
    state: (chat = '') => ({ open: guests.has(chat), consoleOn: !!guests.get(chat)?.consoleOn, pages: guests.size }),
  }
}

module.exports = { allowed, keyCode, claims, devtoolsEvent, createBrowser, ALLOWED_DEVTOOLS, FORWARDED, LONGEST_MESSAGE }
