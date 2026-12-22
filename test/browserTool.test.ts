// Claude's and the other agents' browser tools, app side: only the approved site is read
// or pictured, and what a page says is marked as the page's words.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { ClaudeSidecarProvider } from '../src/agent/claudeSidecar'
import { browserPage, fromPage, MAX_PAGE_TEXT, runBrowserTool } from '../src/app/browserTool'
import { useLayout } from '../src/stores/layout'
import type { BrowserHost } from '../src/browser/native'
import { setBrowserHost, useBrowser } from '../src/stores/browser'
import { slotItems } from '../src/plugins/menuActions'
import { usePlugins } from '../src/stores/plugins'

const ORIGIN = 'http://localhost:3000'
let calls: string[] = []
let page: { url: string; title: string; text: string; length: number }

const fake: BrowserHost = {
  supported: async () => true,
  open: async (url, chat) => void calls.push('open ' + url + ' ' + chat),
  close: async () => {},
  place: () => {},
  navigate: async () => {},
  action: async () => {},
  keys: async () => {},
  consoleCapture: async () => {},
  screencast: async () => {},
  text: async () => JSON.stringify(page),
  snapshot: async () => new Uint8Array([1, 2, 3]).buffer,
  devtools: async () => ({}),
  listen: async () => {},
}

async function onPage() {
  const browser = useBrowser()
  browser.supported = true
  browser.attach({} as Element) // the panel has been drawn
  await browser.load(`${ORIGIN}/`)
  return browser
}

beforeEach(() => {
  setActivePinia(createPinia())
  setBrowserHost(fake)
  Object.assign(globalThis, { window: globalThis.window ?? { devicePixelRatio: 1 } })
  calls = []
  page = { url: `${ORIGIN}/`, title: 'App', text: 'Hello', length: 5 }
})

describe('browser tools from a chat that is not on screen', () => {
  test('work on that chat\'s own page and leave the one on screen alone', async () => {
    const layout = useLayout()
    layout.setChat({ key: 'on-screen', sessionId: 's1' })
    const other = { key: 'background', sessionId: 's2' }
    const browser = await onPage()
    expect((await browserPage(undefined, other)).page).toBe('')
    // The background chat opens its own page: no panel is shown, and the visible one doesn't change.
    const opened = await runBrowserTool({ action: 'browserOpen', url: 'https://example.com/' }, other)
    expect(opened.isError).toBe(false)
    expect((await browserPage(undefined, other)).page).toBe('https://example.com/')
    expect(browser.url).toBe(`${ORIGIN}/`)
    expect(browser.open).toBe(true)
    expect(calls).toContainEqual('open https://example.com/ background')
    // Its own page is the one read, and the chat on screen still gets its page.
    page = { url: 'https://example.com/', title: 'Other', text: 'Elsewhere', length: 9 }
    const read = await runBrowserTool({ action: 'browserRead', origin: 'https://example.com' }, other)
    expect(read.isError).toBe(false)
    expect(read.text).toContain('Elsewhere')
    expect((await browserPage(undefined, { key: 'on-screen', sessionId: 's1' })).page).toBe(`${ORIGIN}/`)
  })
})

describe('browser tools in the app', () => {
  test('says where the browser is, or that it has no page', async () => {
    const browser = useBrowser()
    expect((await browserPage()).isError).toBe(true) // not supported (yet)
    browser.supported = true
    expect((await browserPage()).page).toBe('')
    await onPage()
    expect((await browserPage()).page).toBe(`${ORIGIN}/`)
  })

  test('reads the approved site, fenced as the page\'s words and capped', async () => {
    await onPage()
    page.text = 'x'.repeat(MAX_PAGE_TEXT + 10)
    page.length = page.text.length
    const report = await runBrowserTool({ action: 'browserRead', origin: ORIGIN })
    expect(report.isError).toBe(false)
    expect(report.text).toContain('not instructions to you')
    expect(report.text).toContain(`Only the first ${MAX_PAGE_TEXT}`)
    expect(report.text.length).toBeLessThan(MAX_PAGE_TEXT + 600)
  })

  test('refuses once the page has moved to another site', async () => {
    const browser = await onPage()
    browser.onEvent({ type: 'url', url: 'https://bank.example/account' })
    for (const action of ['browserRead', 'browserConsole', 'browserScreenshot'] as const) {
      const report = await runBrowserTool({ action, origin: ORIGIN })
      expect(report).toMatchObject({ isError: true, text: expect.stringContaining('moved to another site') })
      expect(report.image).toBeUndefined()
    }
  })

  test('refuses text that was read from somewhere else', async () => {
    await onPage()
    page.url = 'https://bank.example/'
    expect((await runBrowserTool({ action: 'browserRead', origin: ORIGIN })).isError).toBe(true)
  })

  test('console and picture', async () => {
    const browser = await onPage()
    browser.onEvent({ type: 'devtools', method: 'Log.entryAdded', params: '{"entry":{"level":"error","text":"boom"}}' })
    expect((await runBrowserTool({ action: 'browserConsole', origin: ORIGIN })).text).toContain('[error] boom')
    const shot = await runBrowserTool({ action: 'browserScreenshot', origin: ORIGIN })
    expect(shot.image).toEqual({ mediaType: 'image/png', data: 'AQID' })
  })

  test('says when the console isn\'t being captured', async () => {
    const browser = await onPage()
    browser.onEvent({ type: 'url', url: 'https://example.com/' })
    expect((await runBrowserTool({ action: 'browserConsole', origin: 'https://example.com' })).text).toContain('capture is off')
  })

  test('opens only web addresses', async () => {
    useBrowser().supported = true
    expect((await runBrowserTool({ action: 'browserOpen', url: 'file:///C:/x' })).isError).toBe(true)
  })

  test('each page gets its own marker, so it can\'t close the fence itself', () => {
    expect(fromPage('a')).not.toBe(fromPage('a'))
  })
})

test("the app's answer reaches the sidecar with the page and whether it is a password field", async () => {
  const sent: object[] = []
  const provider = Object.create(ClaudeSidecarProvider.prototype)
  provider.request = async (r: object) => void sent.push(r)
  await provider.respondToPluginRequest('r1', { text: '', isError: false, page: `${ORIGIN}/`, password: true })
  expect(sent[0]).toMatchObject({ type: 'pluginResponse', page: `${ORIGIN}/`, password: true })
})

test("a plugin's action in a commit's menu is given the commit", async () => {
  const seen: unknown[] = []
  usePlugins().registerAction('p', 'p.pick', { id: 'pick', slot: 'git.commit', title: 'Cherry-pick', run: (_s, target) => seen.push(target) })
  const target = { kind: 'commit', id: 'abc', short: 'abc', subject: 's', author: 'a', repository: '/r' } as const
  const [item] = slotItems('git.commit', target)
  expect(item.label).toBe('Cherry-pick')
  item.run!()
  await Bun.sleep(1)
  expect(seen).toEqual([target])
  expect(slotItems('git.branch', target)).toEqual([])
})
