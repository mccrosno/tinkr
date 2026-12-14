// End-to-end check of api.ui and restyling (Milestone 12) in the real window, over
// CDP. Free (no Claude turns, nothing is sent). Launch the app as described in
// e2e/chat.e2e.ts, then:
//   bun e2e/ui.e2e.ts
//
// Copies the pet and bouncing-ball examples into the real plugins folder as "e2e-..."
// plugins (approved through the settings store first, since the native dialog can't be
// driven over CDP), puts a few made-up entries into the chat on screen, and removes all
// of it at the end. It turns safe mode on and off (your plugins reload) and reloads the
// window, unless a file has unsaved changes or a terminal is open.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { connect, sleep } from './cdp'

const cdp = await connect(Number(process.argv[2] ?? 9222))
const js = <T = unknown>(expr: string) => cdp.evaluate<T>(expr)
const store = (name: string) => `window.__tinkr.pinia._s.get('${name}')`
const plugins = store('plugins')
const settings = store('settings')
const chat = store('chat')
const layout = store('layout')
const pass = (s: string) => console.log('PASS', s)

async function until(label: string, expr: string, timeoutMs = 10_000) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    if (await js<boolean>(expr).catch(() => false)) return
    await sleep(100)
  }
  const log = await js(`JSON.stringify(${plugins}.log.slice(-5).map(l => l.plugin + ': ' + l.text.slice(0, 300)))`).catch(() => '?')
  throw new Error(`timed out waiting for: ${label}\n  log: ${log}`)
}

const root = join(process.env.TINKR_CONFIG_DIR ?? join(homedir(), '.config', 'tinkr'), 'plugins')
const examples = join(import.meta.dir, '..', 'examples', 'plugins')
const ours = { 'e2e-pet': 'pet', 'e2e-ball': 'bouncing-ball', 'e2e-style': null }
const part = (name: string) => `document.querySelector('[data-tk-part~="${name}"]')`
const box = (name: string) => `document.querySelector('[data-tk-overlay="${name}"]')`
/** The bottom of what's drawn on an overlay's canvas, in window coordinates. */
const feet = (name: string) => `(() => {
  const c = ${box(name)}?.querySelector('canvas')
  if (!c || !c.width) return null
  const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
  for (let y = c.height - 1; y >= 0; y--) for (let x = 0; x < c.width; x++) if (data[(y * c.width + x) * 4 + 3] > 128) return c.getBoundingClientRect().y + (y + 1) / devicePixelRatio
  return null
})()`
const onFeet = `Math.abs(${feet('e2e-pet')} - ${part('chat.composer')}.getBoundingClientRect().y) <= 1.5`
const same = (a: string, b: string) => `['x', 'y', 'width', 'height'].every((k) => Math.abs((${a}).getBoundingClientRect()[k] - (${b}).getBoundingClientRect()[k]) < 1)`

/** Made-up chat entries have ids far above real ones, so they can be taken out again. */
const FAKE = 900_000
// In place: `messages` is computed from the chat on screen, so assigning to it does nothing.
const removeFake = `(() => { const all = ${chat}.messages; for (let i = all.length - 1; i >= 0; i--) if (all[i].id >= ${FAKE}) all.splice(i, 1) })()`
let safeModeWas: unknown

try {
  if (!existsSync(root)) throw new Error(`no plugins folder at ${root}`)
  await until('app ready', `!!window.__tinkr && ${plugins}?.record('chat')?.state === 'active' && !!${part('chat.composer')}`, 30_000)
  if (await js<boolean>(`${chat}.busy || !!${plugins}.safeMode`)) throw new Error('a reply is running or safe mode is on; try again when neither is')
  safeModeWas = await js(`${settings}.appValue('plugins.safeMode', null)`)
  await js(`${layout}.show('chat')`)

  // 1. The examples load from disk with the "ui" permission.
  for (const [name, example] of Object.entries(ours)) {
    await js(`${settings}.setApproval('${name}', true, ${example ? `['ui']` : '[]'})`)
    mkdirSync(join(root, name), { recursive: true })
    const code = example
      ? readFileSync(join(examples, example, 'index.js'), 'utf8')
      : `export function activate(api) { api.styles.add('[data-tk-part~="chat.send"] { border-radius: 3px }') }\n`
    writeFileSync(join(root, name, 'index.js'), code)
    const manifest = example ? JSON.parse(readFileSync(join(examples, example, 'plugin.json'), 'utf8')) : {}
    writeFileSync(join(root, name, 'plugin.json'), JSON.stringify({ ...manifest, name }))
    await until(`${name} active`, `${plugins}.record('${name}')?.state === 'active'`)
  }
  await until('a one-part selector wins', `getComputedStyle(${part('chat.send')}).borderTopLeftRadius === '3px'`)
  pass('the examples load; a one-part selector beats Tinkr’s own style')

  // 2. The parts that are on screen without a folder, with a few entries of every kind.
  await js(`${chat}.messages.push(
    { id: ${FAKE}, role: 'user', text: 'A made-up question from the check' },
    { id: ${FAKE + 1}, role: 'assistant', text: 'A made-up reply, long enough to give the ball and the text reader something to find.' },
    { id: ${FAKE + 2}, role: 'tool', text: '', tool: { id: 'e2e', name: 'Read', summary: 'a.ts', status: 'done' } },
  )`)
  // Enough text to fill the conversation, so the ball can't settle where there's none.
  await js(`for (let i = 0; i < 12; i++) ${chat}.messages.push({ id: ${FAKE + 10} + i, role: 'assistant', text: 'Filler words for the ball to run into, again and again, from one side of the conversation to the other.' })`)
  await sleep(500)
  const names = ['window', 'titlebar', 'titlebar.search', 'dock', 'card', 'card.header', 'tab', 'panel', 'chat', 'chat.messages', 'chat.message', 'chat.bubble', 'chat.tool', 'chat.composer', 'chat.input', 'chat.toolbar', 'chat.attach', 'chat.picker', 'chat.send']
  const missing = await js<string[]>(`${JSON.stringify(names)}.filter((n) => !document.querySelector('[data-tk-part~="' + n + '"]'))`)
  if (missing.length) throw new Error('parts not found: ' + missing.join(', '))
  pass(`${names.length} named parts are on screen`)

  // 3. Overlays cover their parts, draw where they should, and follow.
  await until('pet over the chat', `!!${box('e2e-pet')} && ${same(box('e2e-pet'), part('chat'))}`)
  await until('pet on the message box', onFeet)
  await until('ball over the messages', same(box('e2e-ball'), part('chat.messages')))
  const draft = await js<string>(`${chat}.draft`)
  await js(`${chat}.draft = 'one\\ntwo\\nthree\\nfour\\nfive\\nsix'`)
  await sleep(500)
  await until('pet follows a taller message box', onFeet)
  await js(`${chat}.draft = ${JSON.stringify(draft)}`)
  await js(`${layout}.hide('chat')`)
  await until('hidden with the chat', `getComputedStyle(${box('e2e-pet')}).display === 'none'`)
  await js(`${layout}.show('chat')`)
  await until('back with the chat', `getComputedStyle(${box('e2e-pet')}).display === 'block' && ${onFeet}`)
  pass('overlays cover their parts, follow the message box, and hide with the panel')

  await until('the ball knocks a word loose', `!!${box('e2e-ball')}.querySelector('[data-tk-grab]') && CSS.highlights.get('tk-grabbed').size > 0`, 30_000)
  pass('the ball grabs words')

  // 4. A card waiting for an answer is never covered.
  await js(`${chat}.messages.push({ id: ${FAKE + 3}, role: 'permission', text: '', permission: { requestId: 'e2e', toolName: 'Bash', summary: 'ls', state: 'pending' } })`)
  await sleep(300)
  await js(`(() => { const s = ${part('chat.messages')}; s.scrollTop = s.scrollHeight })()`)
  await until('hole cut', `getComputedStyle(${box('e2e-ball')}).clipPath.startsWith('path(')`)
  await js(removeFake)
  await until('hole closed', `getComputedStyle(${box('e2e-ball')}).clipPath === 'none'`)
  pass('a hole is cut around a pending permission card')

  // 5. Safe mode takes everything off the screen, and leaving it brings it back.
  await js(`${settings}.setAppValue('plugins.safeMode', true)`)
  await until('everything gone', `!document.querySelector('[data-tk-overlay], style[data-tk-plugin^="e2e-"]') && !CSS.highlights.get('tk-grabbed')?.size`)
  await js(`${settings}.setAppValue('plugins.safeMode', false)`)
  await until('everything back', `!!${box('e2e-pet')} && !!${box('e2e-ball')} && !!document.querySelector('style[data-tk-plugin="e2e-style"]')`, 20_000)
  pass('safe mode removes overlays and styles; leaving it restores them')

  // 6. A reload of the window: plugins attach again once the panels are laid out.
  if (await js<boolean>(`${store('terminal')}.tabs.length > 0 || ${store('editor')}.tabs.some((t) => t.text !== t.savedText)`)) {
    console.log('SKIP reloading the window: a terminal is open or a file has unsaved changes')
  } else {
    await js(`(${settings}.flush(), 0)`)
    await sleep(500)
    await cdp.send('Page.reload')
    await sleep(1000)
    await until('pet back after a reload', `!!window.__tinkr && !!${box('e2e-pet')} && ${onFeet}`, 40_000)
    pass('after a reload of the window the overlays attach again')
  }
  console.log('all passed')
} finally {
  await js(removeFake).catch(() => {})
  if (safeModeWas !== undefined) await js(`${settings}.setAppValue('plugins.safeMode', ${safeModeWas === null ? 'undefined' : JSON.stringify(safeModeWas)})`).catch(() => {})
  for (const name of Object.keys(ours)) rmSync(join(root, name), { recursive: true, force: true })
  await sleep(1000)
  for (const name of Object.keys(ours)) await js(`${settings}.forgetPlugin('${name}')`).catch(() => {})
  await js(`(${settings}.flush(), 0)`).catch(() => {})
  cdp.close()
}
process.exit(0)
