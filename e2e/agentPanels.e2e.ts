// Checks of 3.5.8 in the real window, over CDP. No Claude turns, so it's free. Start a second
// copy with its own config (`dev-second.ps1`, DevTools port 9333), then:
//   bun e2e/agentPanels.e2e.ts 9333
//
// Covers: "All panels" stops at about 340px and its header covers the popup's top padding;
// an agent's `show` docks the panel in the chat's own layout (never floats, other chats keep
// theirs); a chat that is not on screen keeps a "window" change to itself unless the user
// let it reach every chat, and then changes the shared layout. Panels it opens are closed again.

import { connect, sleep } from './cdp'

const cdp = await connect(Number(process.argv[2] ?? 9222))
await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
const js = <T = unknown>(expr: string) => cdp.evaluate<T>(expr)
const layout = `window.__tinkr.pinia._s.get('layout')`
const results: string[] = []
const failures: string[] = []
function check(label: string, ok: boolean, detail = '') {
  const line = `${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : ` ${detail}`}`
  console.log(line)
  results.push(line)
  if (!ok) failures.push(line)
}
async function until(label: string, expr: string, timeoutMs = 20_000) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    if (await js<boolean>(expr)) return
    await sleep(100)
  }
  throw new Error('timed out waiting for: ' + label)
}

await until('layout ready', `!!${layout}?.view?.()`, 60_000)

// The change_layout code the agent's tool calls, from the page's own module graph.
await js(`(async () => {
  window.__ap = {
    ...(await import('/src/app/panels.ts')),
    picks: await import('/src/app/layoutPicks.ts'),
  }
})()`)
/** What change_layout answers, as JSON. `as` is a chat ref; the on-screen chat when null. */
const change = (c: object, as: object | null) =>
  js<{ text: string; isError: boolean }>(`JSON.stringify(window.__ap.changeLayout(${JSON.stringify(c)}, ${as ? JSON.stringify(as) : 'null'}))`).then((s) => JSON.parse(String(s)))
const state = (panel: string) => js<string>(`${layout}.state(${JSON.stringify(panel)})`)
const floats = () => js<string[]>(`${layout}.floats.map(f => f.panel)`)
const own = () => js<boolean>(`${layout}.hasOwnLayout`)
const docked = (panel: string) => js<boolean>(`window.__tinkrDock.panelIds().includes(${JSON.stringify(panel)})`)
const screenRef = await js<{ key: string; sessionId?: string }>(`JSON.parse(JSON.stringify(${layout}.chatRef))`)
const BG = { key: 'e2e-background', sessionId: 'e2e-background' }

// --- 1. "All panels" is short, and its header covers the top padding -----------------------
await js(`document.querySelector('[data-testid=all-panels]').click()`)
await until('list open', `!!document.querySelector('.panel-list')`, 5000)
const m = await js<{ h: number; win: number; headGap: number; scrolled: boolean; headGapAfter: number }>(`(async () => {
  const pop = document.querySelector('.panel-list')
  const head = pop.querySelector('.head')
  const gap = () => Math.round(head.getBoundingClientRect().top - pop.getBoundingClientRect().top)
  const h = Math.round(pop.getBoundingClientRect().height)
  const headGap = gap()
  pop.scrollTop = 200
  await new Promise((r) => setTimeout(r, 100))
  return { h, win: innerHeight, headGap, scrolled: pop.scrollTop > 0, headGapAfter: gap() }
})()`)
const cap = Math.min(340, Math.round(m.win * 0.6)) + 2
check('All panels is capped (340px or 60% of the window)', m.h <= cap, `height ${m.h}, window ${m.win}`)
check('All panels scrolls when it has more rows than fit', m.scrolled, JSON.stringify(m))
// The header sits flush with the popup's top edge (the popup's own 1px border), before and after scrolling.
check('the header covers the popup\'s top padding while scrolling', m.headGap <= 1 && m.headGapAfter <= 1, JSON.stringify(m))
await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.querySelector('.panel-list')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
await sleep(200)

// --- 2. An agent's show docks, in the chat's own layout -----------------------------------
await js(`${layout}.setOwnLayout(false)`)
const target = 'search'
if ((await state(target)) !== 'closed') await change({ op: 'close', panel: target }, null)
await js(`${layout}.setOwnLayout(false)`)
const r2 = await change({ op: 'show', panel: target }, screenRef)
check('show answers without an error', !r2.isError, r2.text)
check('show docks the panel, never floats it', (await state(target)) === 'open' && !(await floats()).includes(target) && (await docked(target)))
check('the chat now keeps a layout of its own, so other chats keep theirs', await own())
// `scopeOf` looks at the shared layout as it is saved: 'chat' means only this chat has it.
check('the panel is not in the shared layout (only this chat has it)', (await js<string>(`${layout}.scopeOf(${JSON.stringify(target)})`)) === 'chat')
await change({ op: 'close', panel: target }, screenRef)
await js(`${layout}.setOwnLayout(false)`)

// --- 3. A chat that is not on screen ------------------------------------------------------
const wide = 'tasks'
if ((await state(wide)) !== 'closed') await change({ op: 'close', panel: wide }, null)
// 3a. Nothing allowed: a "window" change stays in that chat.
const r3 = await change({ op: 'show', panel: wide, scope: 'window' }, BG)
check('background chat, nothing allowed: no error', !r3.isError, r3.text)
check('background chat, nothing allowed: the chat on screen is unchanged', (await state(wide)) === 'closed')
check('background chat, nothing allowed: it did not float over the screen', !(await floats()).includes(wide))
// 3b. The user unticked "Only in this chat": the shared layout changes.
await js(`window.__ap.picks.pushLayoutPick(${JSON.stringify(BG.key)}, false)`)
const r4 = await change({ op: 'show', panel: wide, scope: 'window' }, BG)
check('background chat, every chat allowed: no error', !r4.isError, r4.text)
check('background chat, every chat allowed: the answer says it used the shared layout', /every chat shares/.test(r4.text), r4.text)
check('background chat, every chat allowed: the chat on screen has the panel (shared layout)', (await state(wide)) === 'open')
// 3c. Closing it the same way puts the shared layout back.
await js(`window.__ap.picks.pushLayoutPick(${JSON.stringify(BG.key)}, false)`)
const r5 = await change({ op: 'close', panel: wide, scope: 'window' }, BG)
check('background chat can close it from the shared layout', !r5.isError && (await state(wide)) === 'closed', r5.text)
// 3d. use_layout / chat_layout with "window" is refused: they are about the chat that asks.
const r6 = await change({ op: 'chat_layout', scope: 'window' } as object, BG)
check('chat_layout with scope window is refused', r6.isError, r6.text)

// --- 4. The same, with the chat on screen on a layout of its own --------------------------
await js(`${layout}.setOwnLayout(true)`)
await js(`window.__ap.picks.pushLayoutPick(${JSON.stringify(BG.key)}, false)`)
const r7 = await change({ op: 'show', panel: wide, scope: 'window' }, BG)
check('shared layout changed while the screen chat has its own layout: no error', !r7.isError, r7.text)
check('the chat with its own layout does not get it', (await state(wide)) === 'closed')
await js(`${layout}.setOwnLayout(false)`)
check('...but a chat on the shared layout does', (await state(wide)) === 'open')
await js(`window.__ap.picks.pushLayoutPick(${JSON.stringify(BG.key)}, false)`)
await change({ op: 'close', panel: wide, scope: 'window' }, BG)

const errors = await js<string>(`JSON.stringify((window.__tinkr.pinia._s.get('plugins')?.log ?? []).filter?.((l) => l.level === 'error').slice(-3))`).catch(() => '[]')
console.log('console errors:', errors)
console.log(`\n${results.length - failures.length}/${results.length} passed`)
cdp.close()
process.exit(failures.length ? 1 : 0)
