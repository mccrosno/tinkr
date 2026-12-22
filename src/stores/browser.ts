// The Browser panel's state and the only code that talks to the pages (electron/src/browser.cjs).
// Every chat has its own page (a `Page` below), so an agent in a chat that isn't on screen still has
// a browser to use, and the panel shows the page of the chat that is. The store's own members are the
// on-screen chat's page, so the panel and the plugin API read it as they always did; `pageFor` gives
// any chat's page to the agent tools and to recordings. This turns what a page reports into the panel's
// address, title and console.

import { host as hostBridge } from '../host'
import { defineStore } from 'pinia'
import { computed, ref, shallowReactive, shallowRef, watch, type WritableComputedRef } from 'vue'
import { prefs } from '../app/preferences'
import { addressToUrl, isLocalUrl, rememberedUrl, webUrl } from '../browser/address'
import { chordOf, keyEventOf, type Chord } from '../browser/chords'
import { consoleEntry, withEntry, type ConsoleEntry } from '../browser/console'
import { setBrowserFocus } from '../browser/focus'
import { nativeBrowser, type BrowserAction, type BrowserEvent, type BrowserHost } from '../browser/native'
import { describeNode, startInspect, stopInspect, type PickResult } from '../browser/pick'
import type { ChatRef } from '../layout/chatRecords'
import { useKeybindings } from './keybindings'
import { useLayout } from './layout'
import { usePlugins } from './plugins'
import { useSettings } from './settings'

/** The panel's id, and the key its last address is saved under. */
export const BROWSER_PANEL = 'browser'
const LAST_URL = 'browser.lastUrl'

let host: BrowserHost = nativeBrowser
/** Tests put a fake here. */
export const setBrowserHost = (fake: BrowserHost) => {
  host = fake
}

/** Does this chat reference name the same chat as that one? Either id may be missing until the chat is saved. */
const sameRef = (a: ChatRef, b: ChatRef) => !!((a.sessionId && a.sessionId === b.sessionId) || (a.key && a.key === b.key))

export type Page = ReturnType<typeof makePage>

/** What one chat's page is: its address, console and picking, and the calls that act on it. */
function makePage(id: string, isActive: () => boolean, sendKeys: () => void, setPicking: (on: boolean) => void) {
  /** Null until asked. */
  const open = ref(false)
  const url = ref('')
  const title = ref('')
  const loading = ref(false)
  const canBack = ref(false)
  const canForward = ref(false)
  const crashed = ref(false)
  /** Something to tell the user above the page, with the address it's about. */
  const notice = ref<{ text: string; url: string } | null>(null)
  const entries = ref<ConsoleEntry[]>([])
  /** The user turned console capture on for a page that isn't local. */
  const captureAnyway = ref(false)
  /** Bumped to put the cursor in the address bar. */
  const addressFocus = ref(0)

  const errorCount = computed(() => entries.value.filter((e) => e.level === 'error').length)
  const capturing = computed(() => captureAnyway.value || isLocalUrl(url.value))

  // --- The view, one operation at a time ------------------------------------
  // `open` takes a while and `close` doesn't, so sent together they could arrive the
  // wrong way round and leave a page behind.
  let queue: Promise<unknown> = Promise.resolve()
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const done = queue.then(work)
    queue = done.catch(() => {})
    return done
  }

  // --- Doing things ----------------------------------------------------------
  /** A page has been asked for. Known at once, while `open` waits for the page. */
  let asked = false

  /** Load a web address, creating the page if need be. Rejects with why it couldn't. */
  function load(target: string): Promise<void> {
    const address = target === 'about:blank' ? target : webUrl(target)
    if (!address) return Promise.reject(new Error('Only web addresses can be opened.'))
    notice.value = null
    crashed.value = false
    asked = true
    return inTurn(async () => {
      if (open.value) return host.navigate(address, id)
      url.value = address
      await host.open(address, id).catch((e) => {
        asked = false
        throw e
      })
      open.value = true
    })
  }

  /** Load an address, and when this chat is the one on screen, show the panel: a link, or a plugin's call. */
  async function show(target: string) {
    if (isActive()) useLayout().show(BROWSER_PANEL)
    await load(target)
  }

  /** What was typed in the address bar. */
  async function go(text: string) {
    const address = addressToUrl(text, prefs.browserSearch.get())
    if (!address) {
      if (text.trim()) notice.value = { text: "That kind of address can't be opened here.", url: '' }
      return
    }
    await load(address).catch((e) => (notice.value = { text: String(e), url: '' }))
    void action('focus')
  }

  async function action(what: BrowserAction) {
    if (!open.value && what !== 'unfocus') return
    await host.action(what, id).catch((e) => usePlugins().addLog('browser', 'warn', `${what}: ${e}`))
  }

  /** Bring back the last page, unless one has been asked for already. */
  function restore() {
    const last = lastUrl()
    if (!asked && last) void load(last).catch(() => {})
  }

  async function close() {
    asked = false
    await inTurn(async () => {
      await host.close(id)
      reset()
    })
  }

  function reset() {
    round++
    picking.value = false
    setPicking(false)
    picked.value = null
    sendKeys()
    open.value = false
    loading.value = canBack.value = canForward.value = crashed.value = false
    url.value = title.value = ''
    entries.value = []
    captureSent = false
    if (isActive()) setBrowserFocus(false)
  }

  // --- Picking an element (src/browser/pick.ts) --------------------------------
  const picking = ref(false)
  /** The element the user clicked, with its picture's bytes, for the panel to put in the chat. */
  const picked = ref<(PickResult & { png: ArrayBuffer | null }) | null>(null)
  /** Goes up whenever picking starts or the page changes, so late answers are dropped. */
  let round = 0
  const call = (method: string, params: object) => host.devtools(method, params, id)

  async function startPick() {
    if (!open.value || picking.value) return
    const mine = ++round
    picking.value = true
    setPicking(true)
    notice.value = null
    sendKeys()
    try {
      await startInspect(call)
      // Cancelled while it was starting: take the outline away again.
      if (mine !== round || !picking.value) return void (await stopInspect(call))
      await action('focus')
    } catch (e) {
      if (mine !== round) return
      await stopPick()
      notice.value = { text: `Couldn't start picking: ${e instanceof Error ? e.message : String(e)}`, url: '' }
    }
  }

  async function stopPick() {
    if (!picking.value) return
    round++
    picking.value = false
    setPicking(false)
    sendKeys()
    if (open.value) await stopInspect(call)
  }

  async function pickNode(params: string) {
    if (!picking.value) return
    const nodeId = (JSON.parse(params) as { backendNodeId?: unknown }).backendNodeId
    const from = url.value
    await stopPick()
    const mine = round
    if (typeof nodeId !== 'number') return
    try {
      await call('DOM.enable', {})
      const found = await describeNode(call, nodeId, from).finally(() => call('DOM.disable', {}).catch(() => {}))
      if (mine !== round) return
      if (found === 'password') return void (notice.value = { text: "Password fields can't be picked.", url: '' })
      if (!found) return void (notice.value = { text: "Couldn't read that element.", url: '' })
      let png: ArrayBuffer | null = null
      if (found.place) {
        // A moment for the outline to be gone from the picture.
        await new Promise((r) => setTimeout(r, 150))
        png = await picture().catch(() => null)
      }
      // The page changed while the picture was taken: it may show another one.
      picked.value = { ...found, png: mine === round ? png : null }
    } catch (e) {
      if (mine === round) notice.value = { text: `Couldn't read that element: ${e instanceof Error ? e.message : String(e)}`, url: '' }
    }
  }

  /** The page's address, title and text as JSON, for Claude's `browser_read`. */
  const readText = () => host.text(id)
  async function devtools(method: string, params: object) {
    // An agent's click while the user is picking would count as the user's pick.
    if (method.startsWith('Input.')) await stopPick()
    return host.devtools(method, params, id)
  }
  /** A PNG of the page, for `browser_screenshot` and recordings. It needs no panel on screen. */
  const picture = () => host.snapshot(id)

  /** The address to come back to ("" for none). */
  const lastUrl = () => {
    const saved = useSettings().appValue<unknown>(LAST_URL, '')
    return typeof saved === 'string' ? saved : ''
  }

  // --- Console ----------------------------------------------------------------
  let captureSent = false
  watch([open, capturing], ([isOpen, on]) => {
    if (!isOpen || on === captureSent) return
    captureSent = on
    // Not supported everywhere: the console then just stays empty.
    void host.consoleCapture(on, id).catch(() => {})
  })

  // --- What the page says ----------------------------------------------------
  function onEvent(e: BrowserEvent) {
    switch (e.type) {
      case 'url':
        if (e.url !== url.value) leftPage()
        url.value = e.url
        if (isActive() && rememberedUrl(e.url)) useSettings().setAppValue(LAST_URL, rememberedUrl(e.url))
        break
      case 'title':
        title.value = e.title
        break
      case 'loading':
        loading.value = e.loading
        // A new page starts with an empty console.
        if (e.loading) {
          leftPage()
          entries.value = []
          notice.value = null
          crashed.value = false
        }
        break
      case 'history':
        canBack.value = e.canBack
        canForward.value = e.canForward
        break
      case 'focus':
        if (!isActive()) break
        setBrowserFocus(e.focused)
        // So that Ctrl+W and the like act on this card.
        if (e.focused) useLayout().show(BROWSER_PANEL)
        break
      case 'key':
        if (isActive()) runShortcut(e, picking.value, stopPick, () => addressFocus.value++)
        break
      case 'download':
        loading.value = false
        notice.value = { text: "Downloads aren't saved here.", url: e.url }
        break
      case 'external':
        if (e.url.startsWith('mailto:')) void hostBridge.shell.openUrl({ url: e.url }).catch(() => {})
        else notice.value = { text: "The page tried to open an address that isn't a web page.", url: '' }
        break
      case 'devtools': {
        if (e.method === 'Overlay.inspectNodeRequested') return void pickNode(e.params)
        if (e.method === 'Overlay.inspectModeCanceled') return void stopPick()
        const entry = consoleEntry(e.method, e.params)
        if (entry) entries.value = withEntry(entries.value, entry)
        break
      }
      case 'frame':
        frame = e.data
        break
      case 'crashed':
        leftPage()
        crashed.value = true
        loading.value = false
        break
    }
  }

  // --- Frames, for recordings -----------------------------------------------------
  /** The newest frame the page pushed (a base64 JPEG), while frames are on. Not reactive: it changes many times a second. */
  let frame: string | null = null
  const latestFrame = () => frame
  /** The page starts pushing its frames. They are far quicker than asking for a picture each time. */
  async function startFrames() {
    frame = null
    await host.screencast(true, id)
  }
  async function stopFrames() {
    await host.screencast(false, id).catch(() => {})
    frame = null
  }

  /** Another page: stop picking, and forget a pick still being read. */
  function leftPage() {
    round++
    if (!picking.value) return
    picking.value = false
    setPicking(false)
    sendKeys()
    void stopInspect(call)
  }

  return {
    id, open, url, title, loading, canBack, canForward, crashed, notice, entries, errorCount, capturing, captureAnyway,
    addressFocus, picking, picked, startPick, stopPick, startFrames, stopFrames, latestFrame, load, show, go, action, close, restore, lastUrl, onEvent, readText, picture, devtools,
  }
}

/** Puts the cursor in the address bar, as in any browser. */
const ADDRESS_KEY = 'ctrl+l'

function runShortcut(chord: Chord, picking: boolean, stopPick: () => Promise<void>, focusAddress: () => void) {
  if (picking && chord.key === chordOf('escape')!.key) return void stopPick()
  const event = keyEventOf(chord)
  if (!event) return
  const command = useKeybindings().commandForKey(event)
  if (command) void usePlugins().executeCommand(command.id).catch(() => {})
  else if (chord.ctrl && !chord.alt && !chord.shift && event.key === 'l') focusAddress()
}

export const useBrowser = defineStore('browser', () => {
  /** Null until asked. */
  const supported = ref<boolean | null>(null)

  // --- The chats' pages --------------------------------------------------------
  /** Which chats there are, so a chat that got its saved id is still the same chat. */
  const refs = new Map<string, ChatRef>()
  const pages = shallowReactive(new Map<string, Page>())
  const claimedPicking = new Set<string>()

  /** Tinkr's id for a chat's page. */
  function idOf(chat: ChatRef): string {
    for (const [id, known] of refs) {
      if (!sameRef(known, chat)) continue
      if (chat.sessionId && !known.sessionId) known.sessionId = chat.sessionId
      return id
    }
    const id = chat.key || chat.sessionId || 'chat'
    refs.set(id, { ...chat })
    return id
  }

  const layout = useLayout()
  const activeId = computed(() => idOf(layout.chatRef))

  function ensure(id: string): Page {
    let page = pages.get(id)
    if (!page) {
      page = makePage(id, () => id === activeId.value, sendKeys, (on) => (on ? claimedPicking.add(id) : claimedPicking.delete(id)))
      pages.set(id, page)
    }
    return page
  }

  /** The page of a chat (made when first asked for). No chat means the one on screen. */
  function pageFor(chat?: ChatRef | null): Page {
    return ensure(chat ? idOf(chat) : activeId.value)
  }

  // The on-screen chat's page exists from the start, so the members below always have one to read.
  ensure(activeId.value)
  watch(activeId, (id) => ensure(id), { flush: 'sync' })
  const current = computed(() => pages.get(activeId.value) ?? ensure(activeId.value))

  // --- The panel ---------------------------------------------------------------
  /** The element the on-screen chat's page is drawn over. */
  const area = shallowRef<Element | null>(null)

  /** The panel's page area, or null when the panel goes away. */
  function attach(element: Element | null) {
    area.value = element
  }

  // The page of the chat on screen is laid over the panel; every other page waits out of sight, still running.
  watch(
    [area, activeId],
    ([element, id], before) => {
      const was = before?.[1]
      if (was && was !== id) host.place(was, null)
      host.place(id, element)
    },
    { immediate: true, flush: 'post' },
  )

  /** Shows or reads the on-screen chat's page. */
  const mirror = <T>(key: keyof Page): WritableComputedRef<T> =>
    computed({
      get: () => (current.value[key] as { value: T }).value,
      set: (v: T) => void ((current.value[key] as { value: T }).value = v),
    })
  const call = <A extends unknown[], R>(key: keyof Page) => (...args: A): R => (current.value[key] as unknown as (...a: A) => R)(...args)

  /** Cookies, cache and storage. */
  async function clearData() {
    await host.action('clear', activeId.value)
  }

  /** Open this page in the system's own browser. */
  const openOutside = (target = current.value.url.value) => (webUrl(target) ? hostBridge.shell.openUrl({ url: target }).catch(() => {}) : undefined)

  // --- Shortcuts --------------------------------------------------------------
  /** Tinkr's shortcuts that the pages take from the website. */
  let claimed: string[] = []
  function sendKeys() {
    const bindings = claimedPicking.size ? [...claimed, 'escape'] : claimed
    void host.keys(bindings.map(chordOf).filter((c): c is Chord => !!c)).catch(() => {})
  }

  /** What a page reported. Without a chat it is about the one on screen. */
  function onEvent(e: BrowserEvent) {
    const page = e.chat !== undefined && e.chat !== '' ? pages.get(e.chat) : undefined
    ;(page ?? current.value).onEvent(e)
  }

  let started = false
  /** Called once at startup. */
  async function init() {
    if (started) return
    started = true
    supported.value = await host.supported().catch(() => false)
    if (!supported.value) return
    // A reload of Tinkr's page (development) would leave the old guests behind.
    await host.close().catch(() => {})
    await host.listen(onEvent)
    const keys = useKeybindings()
    watch(
      () => [...new Set([ADDRESS_KEY, ...keys.shortcuts.filter((s) => s.where === 'app' && s.binding).map((s) => s.binding!)])],
      (bindings, before) => {
        if (before && bindings.join(' ') === before.join(' ')) return
        claimed = bindings
        sendKeys()
      },
      { immediate: true },
    )
  }

  /** Bring back the last page, unless one has been asked for already. */
  function restore() {
    if (supported.value) current.value.restore()
  }

  return {
    supported,
    open: mirror<boolean>('open'),
    url: mirror<string>('url'),
    title: mirror<string>('title'),
    loading: mirror<boolean>('loading'),
    canBack: mirror<boolean>('canBack'),
    canForward: mirror<boolean>('canForward'),
    crashed: mirror<boolean>('crashed'),
    notice: mirror<{ text: string; url: string } | null>('notice'),
    entries: mirror<ConsoleEntry[]>('entries'),
    errorCount: mirror<number>('errorCount'),
    capturing: mirror<boolean>('capturing'),
    captureAnyway: mirror<boolean>('captureAnyway'),
    addressFocus: mirror<number>('addressFocus'),
    picking: mirror<boolean>('picking'),
    picked: mirror<(PickResult & { png: ArrayBuffer | null }) | null>('picked'),
    startPick: call<[], Promise<void>>('startPick'),
    stopPick: call<[], Promise<void>>('stopPick'),
    load: call<[string], Promise<void>>('load'),
    show: call<[string], Promise<void>>('show'),
    go: call<[string], Promise<void>>('go'),
    action: call<[BrowserAction], Promise<void>>('action'),
    close: call<[], Promise<void>>('close'),
    readText: call<[], Promise<string>>('readText'),
    picture: call<[], Promise<ArrayBuffer>>('picture'),
    devtools: call<[string, object], Promise<unknown>>('devtools'),
    lastUrl: call<[], string>('lastUrl'),
    attach, restore, clearData, openOutside, init, onEvent, pageFor,
  }
})
