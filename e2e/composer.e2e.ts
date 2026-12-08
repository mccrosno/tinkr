// Checks the message box (Markdown with its marks hidden, lists that carry on) and the chat
// list's pinning and dragging, in a running copy, over the DevTools protocol. No Claude
// turn is needed. Run a second copy (dev-second.ps1), then:  bun e2e/composer.e2e.ts 9333 [shots-dir]

import { connect, sleep } from './cdp'

const port = Number(process.argv[2] ?? 9222)
const shots = process.argv[3]
const cdp = await connect(port)
const js = <T = unknown>(expr: string) => cdp.evaluate<T>(expr)
const chat = `window.__tinkr.pinia._s.get('chat')`
const pass = (s: string) => console.log('PASS', s)
const fail = (s: string): never => {
  throw new Error(s)
}
const check = (ok: boolean, what: string) => (ok ? pass(what) : fail(what))

async function snap(name: string) {
  if (!shots) return
  const r = await cdp.send('Page.captureScreenshot', { format: 'png' })
  await Bun.write(`${shots}/${name}.png`, Buffer.from(r.result.data, 'base64'))
}

const key = async (key: string, code: string, vk: number, modifiers = 0) => {
  for (const type of ['rawKeyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, modifiers })
}
const SHIFT = 8
const type = (text: string) => cdp.send('Input.insertText', { text })
const draft = () => js<string>(`${chat}.draft`)
const focusBox = async () => {
  await js(`document.querySelector('.composer-input .cm-content').focus()`)
  await sleep(100)
}

await js(`location.reload()`)
await sleep(2500)
await js(`${chat}.draft = ''`)
await focusBox()

// 1. Markdown: styled, marks hidden once the caret is elsewhere.
await type('**hello** *hello* ~test~ and more')
await sleep(150)
check((await draft()) === '**hello** *hello* ~test~ and more', 'what is typed stays plain text, marks and all')
const shown = await js<string>(`document.querySelector('.composer-input .cm-content').innerText`)
check(shown.replace(/\s+/g, ' ').trim() === 'hello hello test and more', `the marks are not shown (the box shows: ${JSON.stringify(shown)})`)
check(await js<boolean>(`getComputedStyle(document.querySelector('.cm-md-bold')).fontWeight >= 600`), 'bold text is bold')
check(await js<boolean>(`getComputedStyle(document.querySelector('.cm-md-italic')).fontStyle === 'italic'`), 'italic text is italic')
check(await js<boolean>(`getComputedStyle(document.querySelector('.cm-md-strike')).textDecorationLine.includes('line-through')`), 'strike text is struck')
await snap('1-markdown')

// 2. Moving into a token shows its marks.
for (let i = 0; i < 12; i++) await key('ArrowLeft', 'ArrowLeft', 37)
await key('Home', 'Home', 36)
await key('ArrowRight', 'ArrowRight', 39)
await sleep(100)
const near = await js<string>(`document.querySelector('.composer-input .cm-content').innerText`)
check(near.startsWith('**hello**'), `the caret inside **hello** shows its stars (the box shows: ${JSON.stringify(near.slice(0, 30))})`)
await snap('2-caret-in-bold')

// 3. A list carries on with the new line key.
await js(`${chat}.draft = ''`)
await focusBox()
await type('1. one')
await key('Enter', 'Enter', 13, SHIFT)
await sleep(100)
check((await draft()) === '1. one\n2. ', 'Shift+Enter after "1. one" starts "2. "')
await type('two')
await key('Enter', 'Enter', 13, SHIFT)
await key('Enter', 'Enter', 13, SHIFT)
await sleep(100)
check((await draft()) === '1. one\n2. two\n', 'Shift+Enter on an empty item ends the list')
await js(`${chat}.draft = ''`)
await focusBox()
await type('- a')
await key('Enter', 'Enter', 13, SHIFT)
check((await draft()) === '- a\n- ', 'bullets carry on too')
await snap('3-list')

// 4. Undo still works in the box.
await js(`${chat}.draft = ''`)
await focusBox()
await type('abc')
for (const t of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type: t, key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: 2, text: t === 'keyDown' ? 'z' : undefined })
await sleep(100)
check((await draft()) === '', `Ctrl+Z undoes typing (the box holds ${JSON.stringify(await draft())})`)

// 5. A sent message draws as Markdown, with its line breaks.
await js(`${chat}.messages.push({ id: 'u1', role: 'user', text: '**bold** and *italic*\\nsecond line\\n\\n1. one\\n2. two', turnId: 't' })`)
await sleep(300)
const bubble = await js<string>(`document.querySelector('.msg.user .bubble').innerHTML`)
check(bubble.includes('<strong>bold</strong>') && bubble.includes('<em>italic</em>') && bubble.includes('<br>') && bubble.includes('<ol>'), 'a sent message shows bold, italic, its line break and its list')
await snap('4-sent')
await js(`${chat}.messages.pop()`)

// 6. Chat list: pin by button, reorder by dragging.
await js(`(() => {
  const c = ${chat}
  const now = Date.now()
  c.chats = ['alpha', 'bravo', 'charlie', 'delta'].map((t, i) => ({ sessionId: 'sess-' + t, title: t, lastModified: now - i * 1000, folder: null }))
})()`)
await js(`window.__tinkr.pinia._s.get('settings').setAppValue('chat.pinned', undefined)`)
await js(`window.__tinkr.pinia._s.get('settings').setAppValue('chat.order', undefined)`)
// The Chats panel may be hidden (the rail button shows it, or hides it again): show it if it has no size.
const listSize = () => js<number>(`document.querySelector('nav.chats')?.getBoundingClientRect().height ?? 0`)
if ((await listSize()) === 0) {
  await js(`document.querySelector('button[aria-label="Chats"]').click()`)
  await sleep(500)
}
check((await listSize()) > 0, 'the chat list is open')
const section = (name: string) => js<string[]>(`[...document.querySelectorAll('nav.chats section[data-section=${name}] li[data-session]')].map(li => li.dataset.session)`)

const pinButton = (id: string) => `(async () => {
  document.querySelector('nav.chats li[data-session="${id}"] .actions button').click()
  await new Promise((done) => setTimeout(done, 50))
  document.querySelector('[data-tk-part=menu] [data-action=pin]').click()
})()`
await js(pinButton('sess-charlie'))
await js(pinButton('sess-alpha'))
await sleep(200)
check(JSON.stringify(await section('pinned')) === JSON.stringify(['sess-charlie', 'sess-alpha']), 'the row menu pins chats in the order pinned')
await snap('5-pinned')

const centerOf = (id: string) => js<{ x: number; y: number; h: number }>(`(() => { const r = document.querySelector('nav.chats li[data-session="${id}"]').getBoundingClientRect(); return { x: r.left + r.width / 3, y: r.top + r.height / 2, h: r.height } })()`)
const mouse = (type: string, x: number, y: number, extra: object = {}) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra })
async function drag(fromId: string, toY: (to: { y: number; h: number }) => number, toId: string) {
  const a = await centerOf(fromId)
  const b = await centerOf(toId)
  await mouse('mousePressed', a.x, a.y)
  const y = toY(b)
  for (let i = 1; i <= 8; i++) await mouse('mouseMoved', a.x, a.y + ((y - a.y) * i) / 8)
  await sleep(100)
  await snap('6-dragging')
  await mouse('mouseReleased', a.x, y)
  await sleep(200)
}

// Alpha (second pinned) dragged to the top half of charlie (first pinned).
await drag('sess-alpha', (b) => b.y - b.h / 3, 'sess-charlie')
check(JSON.stringify(await section('pinned')) === JSON.stringify(['sess-alpha', 'sess-charlie']), 'dragging a pinned chat above another reorders them')

// Delta (not pinned) dragged to the lower half of the last pinned row: pinned at the end.
await drag('sess-delta', (b) => b.y + b.h / 3, 'sess-charlie')
check(JSON.stringify(await section('pinned')) === JSON.stringify(['sess-alpha', 'sess-charlie', 'sess-delta']), 'dragging an unpinned chat into the pinned ones pins it there')

// Charlie dragged down onto an unpinned row: unpinned.
await drag('sess-charlie', (b) => b.y, 'sess-bravo')
check(JSON.stringify(await section('pinned')) === JSON.stringify(['sess-alpha', 'sess-delta']), 'dragging a pinned chat out of the pinned ones unpins it')
check(!(await js<boolean>(`${chat}.sessionId === 'sess-charlie'`)), 'a drag does not open the chat')

// Alt+Down moves a pinned chat from the keyboard.
await js(`document.querySelector('nav.chats li[data-session="sess-alpha"] .open').focus()`)
await key('ArrowDown', 'ArrowDown', 40, 1)
await sleep(200)
check(JSON.stringify(await section('pinned')) === JSON.stringify(['sess-delta', 'sess-alpha']), 'Alt+Down moves a pinned chat down')

// Chats that aren't pinned can be dragged into any order too, and "Sort by date" undoes it.
const restRows = () => js<string[]>(`[...document.querySelectorAll('nav.chats section[data-section=rest] li[data-session]')].map(li => li.dataset.session)`)
check(JSON.stringify(await restRows()) === JSON.stringify(['sess-bravo', 'sess-charlie']), 'before any reordering the others are by date')
await drag('sess-charlie', (b) => b.y - b.h / 3, 'sess-bravo')
check(JSON.stringify(await restRows()) === JSON.stringify(['sess-charlie', 'sess-bravo']), 'dragging one unpinned chat above another reorders them')
check(await js<boolean>(`document.querySelector('nav.chats button.by-date') !== null`), 'a "Sort by date" button appears')
await snap('7-manual-order')
await js(`document.querySelector('nav.chats button.by-date').click()`)
await sleep(200)
check(JSON.stringify(await restRows()) === JSON.stringify(['sess-bravo', 'sess-charlie']) && !(await js<boolean>(`!!document.querySelector('nav.chats button.by-date')`)), '"Sort by date" brings the by-date order back')
await js(`window.__tinkr.pinia._s.get('settings').setAppValue('chat.pinned', undefined)`)
await js(`window.__tinkr.pinia._s.get('settings').setAppValue('chat.order', undefined)`)
console.log('all checks passed')
cdp.close()
process.exit(0)
