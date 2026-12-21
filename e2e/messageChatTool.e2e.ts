// A real Claude turn starts a slow helper chat with start_chat, then sends it a message with
// message_chat while it is still counting. The script answers the permission cards the way a
// user would (allow) and prints what each said, then checks that the helper received the
// message as one from its parent and that its reply came back to the parent as a helper reply.
// Uses your real Claude Code login: a few short Haiku turns, a few cents. Run a dev copy on
// its own ports (dev-second.ps1, or TINKR_DEV_PORT and --remote-debugging-port), then:
//   bun e2e/messageChatTool.e2e.ts 9333
// It deletes only the chats it made.

import { connect, sleep } from './cdp'
import { parseHelperReplies } from '../src/chat/helperReply'

const cdp = await connect(Number(process.argv[2] ?? 9222))
const js = <T = unknown>(expr: string) => cdp.evaluate<T>(expr)
const chat = `window.__tinkr.pinia._s.get('chat')`
const ws = `window.__tinkr.pinia._s.get('workspace')`
const pass = (s: string) => console.log('PASS', s)
const TITLE = 'Slow counter (e2e)'
const MARK = 'PONG-7431'

await js(`location.reload()`)
await sleep(1500)
for (let i = 0; i < 100 && !(await js<boolean>(`!!window.__tinkr?.pinia`).catch(() => false)); i++) await sleep(200)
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
const savedMode = await js<string>(`${chat}.mode`)
try {
  // Default mode, so the permission cards are shown (Auto skips the card for a message).
  await js(`${chat}.setMode('default')`)
  await js(`${chat}.setModel('haiku'); ${chat}.setEffort('low')`)
  await js(
    `${chat}.draft = ${JSON.stringify(
      `Do these steps in order, with Tinkr's tools. 1) Call start_chat for exactly one chat: title "${TITLE}", nest true, report false, and the prompt "Count from 1 to 400, one number per line, with no other text. If a message from the chat that started you arrives while you count, do what it says and include its code word in your reply." 2) Right away, while it is still counting, call message_chat with the chat id start_chat gave you, report true, and the message "Please add the code word ${MARK} to the end of your reply." 3) Then end your reply with one line: SENT, or the error text if message_chat failed. Do nothing else.`,
    )}`,
  )
  for (let i = 0; i < 30 && !(await js<boolean>(`!!document.querySelector('.composer [data-testid=send]')`)); i++) await sleep(100)
  await js(`document.querySelector('.composer [data-testid=send]').click()`)

  // Answer cards like a user pressing Allow, and record what each said.
  const seen: string[] = []
  const t1 = Date.now()
  let sawReply = false
  let idleFor = 0
  while (Date.now() - t1 < 300_000) {
    const cards = await js<{ requestId: string; toolName: string; summary: string; note?: string; once?: boolean }[]>(
      `${chat}.messages.filter((m) => m.permission?.state === 'pending').map((m) => ({ requestId: m.permission.requestId, toolName: m.permission.toolName, summary: m.permission.summary, note: m.permission.appChange?.note, once: m.permission.appChange?.once }))`,
    )
    for (const c of cards) {
      seen.push(`${c.toolName} :: ${c.summary}`)
      console.log('CARD', c.toolName, '|', c.summary, c.once === undefined ? '' : `| once=${c.once}`, c.note ? `| ${c.note}` : '')
      await js(`${chat}.respondToPermission(${JSON.stringify(c.requestId)}, 'allow')`)
    }
    // The helper's reply comes back as a user-role message made of helper replies.
    const texts = await js<string[]>(`${chat}.messages.filter((m) => m.role === 'user').map((m) => m.text)`)
    sawReply = texts.some((t) => parseHelperReplies(t).some((r) => !r.message && r.text.includes(MARK)))
    const idle = await js<boolean>(`!${chat}.activeTurnId && ${chat}.queue.length === 0`)
    idleFor = idle ? idleFor + 1 : 0
    if (sawReply && idle) break
    // Nothing has happened for a while: stop waiting and say what did.
    if (idleFor > 60) break
    await sleep(400)
  }
  const tools = await js<string[]>(`${chat}.messages.filter((m) => m.tool).map((m) => m.tool.name + ' -> ' + m.tool.status + ' ' + String(m.tool.result ?? '').slice(0, 220))`)
  console.log('TOOLS', tools)
  console.log('SAID', await js<string>(`[...${chat}.messages].reverse().find((m) => m.role === 'assistant' && m.text)?.text ?? ''`))
  if (!seen.some((s) => s.includes('start_chat'))) throw new Error('start_chat was never asked about: ' + JSON.stringify(seen))
  const card = seen.find((s) => s.includes('message_chat'))
  if (!card) throw new Error('message_chat was never asked about: ' + JSON.stringify(seen))
  if (!card.includes('Slow counter') && !card.includes('Count from 1')) throw new Error('the message card does not name the chat: ' + card)
  pass('both cards were shown, and the message card named the chat and what was sent')

  if (!sawReply) throw new Error(`the helper's reply with ${MARK} never came back to the parent`)
  pass("the helper's reply, with the code word, came back to the parent as a helper reply")

  // The helper saw the message as one from its parent (not typed by the user).
  await js(`${chat}.refreshChats()`)
  await sleep(800)
  const id = await js<string | null>(`[...${chat}.liveChats, ...${chat}.chats].find((c) => c.title === '${TITLE}')?.sessionId ?? null`)
  if (!id) throw new Error('the helper chat is not in the list')
  if (!(await js<boolean>(`${chat}.openChat(${JSON.stringify(id)})`))) throw new Error('could not open the helper chat')
  const helperTexts = await js<string[]>(`${chat}.messages.filter((m) => m.role === 'user').map((m) => m.text)`)
  const fromParent = helperTexts.flatMap((t) => parseHelperReplies(t)).find((r) => r.message)
  if (!fromParent?.text.includes(MARK)) throw new Error('the helper did not get the message as one from its parent: ' + JSON.stringify(helperTexts).slice(0, 400))
  pass('the helper got the message as one from its parent chat')
} finally {
  await js(`(async () => { const c = ${chat}; await c.refreshChats(); for (const x of [...c.chats]) if (x.title.includes('Slow counter') || x.title.startsWith('Do these steps in order') || x.title.startsWith('Count from 1')) await c.deleteChat(x.sessionId) })()`).catch(() => {})
  await js(`${chat}.setModel(${JSON.stringify(savedModel)}); ${chat}.setEffort(${JSON.stringify(savedEffort)}); ${chat}.setMode(${JSON.stringify(savedMode)})`).catch(() => {})
  cdp.close()
}
