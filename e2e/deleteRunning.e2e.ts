// Deleting a chat while it is still replying, through the real list: right-click the row,
// Delete, read the question, confirm. Uses your real Claude Code login: one short Haiku
// turn at low effort (a few cents) that is stopped part way. Run the dev copy
// (dev-second.ps1), then:   bun e2e/deleteRunning.e2e.ts 9333
// It only deletes the chat it made.

import { connect, sleep } from './cdp'

const cdp = await connect(Number(process.argv[2] ?? 9222))
const js = <T = unknown>(expr: string) => cdp.evaluate<T>(expr)
const chat = `window.__tinkr.pinia._s.get('chat')`
const ws = `window.__tinkr.pinia._s.get('workspace')`
const pass = (s: string) => console.log('PASS', s)
async function until(label: string, expr: string, timeoutMs = 60_000) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    if (await js<boolean>(expr)) return
    await sleep(150)
  }
  throw new Error('timed out waiting for: ' + label)
}

await js(`location.reload()`)
await sleep(1500)
await until('agent ready', `${chat}.cli?.state === 'ok' && ${chat}.models.length > 0`)
if (await js<boolean>(`!!${ws}.root`)) {
  await js(`${ws}.closeFolder()`)
  await until('folder closed', `${chat}.projectRoot === null`)
}
await js(`window.__tinkr.pinia._s.get('layout').show('chats')`)
const savedModel = await js<string>(`${chat}.model`)
const savedEffort = await js<string | null>(`${chat}.effort`)
let id: string | null = null
try {
  await js(`${chat}.setModel('haiku'); ${chat}.setEffort('low')`)
  await js(`${chat}.draft = 'Count from 1 to 400, one number per line, with no other text.'`)
  await sleep(50)
  await js(`document.querySelector('.composer [data-testid=send]').click()`)
  await until('a running turn with a session', `!!${chat}.sessionId && !!${chat}.activeTurnId && ${chat}.activeTurnId !== 'pending' && ${chat}.messages.some((m) => m.role === 'assistant' && m.text.length > 20)`)
  id = await js<string>(`${chat}.sessionId`)
  pass(`chat ${id} is replying`)

  const row = `document.querySelector('li[data-session="${id}"]')`
  await until('its row in the list', `!!${row}`, 10_000)
  await js(`${row}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 60 }))`)
  await until('the row menu', `!!document.querySelector('[data-action=delete]')`, 3000)
  const disabled = await js<boolean>(`document.querySelector('[data-action=delete]').disabled`)
  if (disabled) throw new Error('Delete is disabled for a running chat')
  pass('Delete is enabled while it replies')
  await js(`document.querySelector('[data-action=delete]').click()`)
  await until('the question', `!!document.querySelector('[role=alertdialog]')`, 3000)
  const text = await js<string>(`document.querySelector('[role=alertdialog]').textContent`)
  if (!text.includes('stopped first')) throw new Error('the question does not say it is stopped first: ' + text)
  pass('the question says it is stopped first')
  const stillRunning = await js<boolean>(`!!${chat}.activeTurnId`)
  if (!stillRunning) throw new Error('it finished before it could be deleted; the check proves nothing')
  await js(`document.querySelector('[data-testid=confirm-ok]').click()`)

  await until('the row to go', `!${row}`, 20_000)
  await until('the turn to have ended', `!${chat}.activeTurnId`, 5000)
  await js(`${chat}.refreshChats()`)
  await sleep(500)
  const state = await js<{ listed: boolean; session: string | null; error: string; messages: number }>(
    `({ listed: ${chat}.chats.some((c) => c.sessionId === '${id}'), session: ${chat}.sessionId, error: ${chat}.chatsError, messages: ${chat}.messages.length })`,
  )
  if (state.listed) throw new Error('the chat is still listed after a refresh')
  if (state.error) throw new Error('error shown: ' + state.error)
  if (state.session !== null || state.messages !== 0) throw new Error('the chat on screen was not cleared: ' + JSON.stringify(state))
  pass('stopped, deleted, gone from the list and from the screen')
  id = null
  // It must not come back: the turn's end used to be what saved a chat.
  await sleep(3000)
  await js(`${chat}.refreshChats()`)
  await sleep(500)
  if (await js<boolean>(`${chat}.chats.some((c) => c.title.startsWith('Count from 1'))`)) throw new Error('a copy of the chat came back')
  pass('no copy came back')
} finally {
  if (id) await js(`${chat}.deleteChat('${id}')`).catch(() => {})
  await js(`${chat}.setModel(${JSON.stringify(savedModel)}); ${chat}.setEffort(${JSON.stringify(savedEffort)})`).catch(() => {})
  cdp.close()
}
