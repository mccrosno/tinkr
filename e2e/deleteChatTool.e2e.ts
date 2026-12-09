// A real Claude turn starts a slow helper chat with start_chat, then removes it with
// delete_chat while it is still running. The script answers the two permission cards the
// way a user would (allow) and prints what each card said. Uses your real Claude Code
// login: two short Haiku turns, a few cents. Run the dev copy (dev-second.ps1), then:
//   bun e2e/deleteChatTool.e2e.ts 9333
// It deletes only the chats it made.

import { connect, sleep } from './cdp'

const cdp = await connect(Number(process.argv[2] ?? 9222))
const js = <T = unknown>(expr: string) => cdp.evaluate<T>(expr)
const chat = `window.__tinkr.pinia._s.get('chat')`
const ws = `window.__tinkr.pinia._s.get('workspace')`
const pass = (s: string) => console.log('PASS', s)
const TITLE = 'Slow counter (e2e)'

await js(`location.reload()`)
await sleep(1500)
const t0 = Date.now()
while (!(await js<boolean>(`${chat}.cli?.state === 'ok' && ${chat}.models.length > 0`))) {
  if (Date.now() - t0 > 60_000) throw new Error('agent not ready')
  await sleep(200)
}
if (await js<boolean>(`!!${ws}.root`)) {
  await js(`${ws}.closeFolder()`)
  await sleep(500)
}
await js(`window.__tinkr.pinia._s.get('layout').show('chats')`)
const savedModel = await js<string>(`${chat}.model`)
const savedEffort = await js<string | null>(`${chat}.effort`)
const parent = { id: null as string | null }
try {
  await js(`${chat}.setModel('haiku'); ${chat}.setEffort('low')`)
  await js(
    `${chat}.draft = ${JSON.stringify(
      `Do these steps in order, with Tinkr's tools. 1) Call start_chat for exactly one chat: title "${TITLE}", nest false, report false, and the prompt "Count from 1 to 600, one number per line, with no other text." 2) Call list_tasks or anything quick, then call delete_chat with the chat id start_chat gave you (it is still counting; deleting it stops it). 3) Reply with one line: DELETED, or the error text if delete_chat failed.`,
    )}`,
  )
  for (let i = 0; i < 30 && !(await js<boolean>(`!!document.querySelector('.composer [data-testid=send]')`)); i++) await sleep(100)
  await js(`document.querySelector('.composer [data-testid=send]').click()`)

  // Answer cards like a user pressing Allow, and record what each said.
  const seen: string[] = []
  const t1 = Date.now()
  while (Date.now() - t1 < 240_000) {
    const cards = await js<{ requestId: string; toolName: string; summary: string; note?: string; once?: boolean }[]>(
      `${chat}.messages.filter((m) => m.permission?.state === 'pending').map((m) => ({ requestId: m.permission.requestId, toolName: m.permission.toolName, summary: m.permission.summary, note: m.permission.appChange?.note, once: m.permission.appChange?.once }))`,
    )
    for (const c of cards) {
      seen.push(`${c.toolName} :: ${c.summary}${c.note ? ' :: ' + c.note : ''}`)
      console.log('CARD', c.toolName, '|', c.summary, c.once === undefined ? '' : `| once=${c.once}`, c.note ? `| ${c.note}` : '')
      if (c.toolName.endsWith('delete_chat') && !c.summary.includes('running')) throw new Error('the delete card does not say the chat is running: ' + c.summary)
      await js(`${chat}.respondToPermission(${JSON.stringify(c.requestId)}, 'allow')`)
    }
    if (await js<boolean>(`!${chat}.activeTurnId && ${chat}.messages.some((m) => m.role === 'assistant' && m.done)`)) break
    await sleep(300)
  }
  parent.id = await js<string | null>(`${chat}.sessionId`)
  if (!seen.some((s) => s.includes('start_chat'))) throw new Error('start_chat was never asked about: ' + JSON.stringify(seen))
  if (!seen.some((s) => s.includes('delete_chat'))) throw new Error('delete_chat was never asked about: ' + JSON.stringify(seen))
  pass('both cards were shown, and the delete card named the running chat')

  const reply = await js<string>(`[...${chat}.messages].reverse().find((m) => m.role === 'assistant' && m.text)?.text ?? ''`)
  console.log('REPLY', reply.replace(/\s+/g, ' ').slice(0, 300))
  if (!/DELETED/.test(reply)) throw new Error('Claude did not report DELETED')
  const tools = await js<string[]>(`${chat}.messages.filter((m) => m.tool).map((m) => m.tool.name + ' -> ' + m.tool.status + ' ' + String(m.tool.result ?? '').slice(0, 120))`)
  console.log('TOOLS', tools)

  await js(`${chat}.refreshChats()`)
  await sleep(800)
  const left = await js<{ title: string; running: boolean }[]>(
    `[...${chat}.liveChats, ...${chat}.chats].filter((c) => c.title.includes('Slow counter') || c.title.startsWith('Count from 1')).map((c) => ({ title: c.title, running: ${chat}.liveStatus[c.sessionId] === 'running' }))`,
  )
  if (left.length) throw new Error('the helper chat is still listed: ' + JSON.stringify(left))
  pass('the helper chat is gone from the list and nothing is still running')
  await sleep(3000)
  await js(`${chat}.refreshChats()`)
  await sleep(500)
  if (await js<boolean>(`${chat}.chats.some((c) => c.title.includes('Slow counter') || c.title.startsWith('Count from 1'))`)) throw new Error('a copy came back')
  pass('no copy came back')
} finally {
  // Clean up the chat that did the asking too, and any helper left behind.
  await js(`(async () => { const c = ${chat}; await c.refreshChats(); for (const x of [...c.chats]) if (x.title.includes('Slow counter') || x.title.startsWith('Do these steps in order') || x.title.startsWith('Count from 1')) await c.deleteChat(x.sessionId) })()`).catch(() => {})
  await js(`${chat}.setModel(${JSON.stringify(savedModel)}); ${chat}.setEffort(${JSON.stringify(savedEffort)})`).catch(() => {})
  cdp.close()
}
