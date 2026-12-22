// A message sent while Claude works: its bubble and Claude's reply to it must both show, in
// order (bubble, then the reply). Uses your real Claude Code login: one turn on Sonnet with
// a few short commands, a few cents. Start a second copy (`dev-second.ps1`), then:
//   bun e2e/steerReply.e2e.ts 9333        (slow commands)
//   bun e2e/steerReply.e2e.ts 9333 fast   (quick commands: the message arrives between calls)
//   bun e2e/steerReply.e2e.ts 9333 fast high   (and an effort level, for thinking)
//
// The chat is asked to run a few slow commands; while it does, a message is queued that asks
// for a reply in words before the next command. Then the rows of the chat are read back.

import { connect, deleteTestChats, sleep } from './cdp'

const cdp = await connect(Number(process.argv[2] ?? 9222))
const js = <T = unknown>(expr: string) => cdp.evaluate<T>(expr)
const chat = `window.__tinkr.pinia._s.get('chat')`
const WORD = 'PINEAPPLE'
const FIRST =
  process.argv[3] === 'fast'
    ? 'Run the shell commands "echo 1" through "echo 8", each as its own Bash call, one after another, with one short sentence before each. Then reply "done".'
    : 'Run these three shell commands one after another, each as its own Bash call: "sleep 8", "sleep 8", "sleep 8". Then reply "done".'

async function until(label: string, expr: string, timeoutMs = 60_000) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    if (await js<boolean>(expr)) return
    await sleep(150)
  }
  throw new Error('timed out waiting for: ' + label)
}
await until('agent ready', `!!window.__tinkr && ${chat}.cli?.state === 'ok' && ${chat}.models.length > 0 && !${chat}.busy`)
const savedModel = await js<string>(`${chat}.model`)
let session: string | null = null
let failed = false
let drawnWrong = false
try {
  await js(`${chat}.draft = ''; ${chat}.newChat(); ${chat}.setModel('sonnet'); ${chat}.setEffort(${JSON.stringify(process.argv[4] ?? null)})`)
  await js(`${chat}.send(${JSON.stringify(FIRST)})`)
  await until('first command running', `${chat}.messages.some(m => m.tool?.name === 'Bash')`, 120_000)
  // The message goes in while the turn runs.
  await js(`${chat}.send('While you work: before your next command, write one sentence in words that contains the word ${WORD}.')`)
  const t0 = Date.now()
  while (await js<boolean>(`${chat}.busy`)) {
    if (Date.now() - t0 > 240_000) throw new Error('the turn did not finish')
    // Allow Bash for this check.
    await js(`(() => { const c = ${chat}; for (const m of c.messages) { const p = m.permission; if (p?.state === 'pending') c.respondToPermission(p.requestId, 'allowForChat') } })()`)
    await sleep(300)
  }
  session = await js<string | null>(`${chat}.sessionId`)
  const rows = await js<string>(
    `JSON.stringify(${chat}.messages.map(m => ({ role: m.role, tool: m.tool?.name ?? null, text: (m.text ?? '').replace(/\\s+/g, ' ').slice(0, 90) })))`,
  )
  const list = JSON.parse(rows) as { role: string; tool: string | null; text: string }[]
  list.forEach((r, i) => console.log(String(i).padStart(2), r.role.padEnd(10), (r.tool ?? '').padEnd(8), r.text))
  const bubble = list.findIndex((r) => r.role === 'user' && r.text.startsWith('While you work'))
  const reply = list.findIndex((r) => r.role === 'assistant' && r.text.toUpperCase().includes(WORD))
  console.log('\nbubble at', bubble, 'reply at', reply)
  // What is drawn: the reply's words must be in the window, after the bubble's text.
  const drawn = await js<{ reply: boolean; bubble: boolean; order: boolean }>(`(() => {
    const t = document.body.innerText
    const b = t.indexOf('While you work')
    const r = t.toUpperCase().indexOf('${WORD}', b + 80)
    return { bubble: b >= 0, reply: r >= 0, order: b >= 0 && r > b }
  })()`)
  console.log('drawn:', JSON.stringify(drawn))
  console.log(drawn.reply && drawn.order ? 'PASS the reply is drawn after its bubble' : 'FAIL the reply to the message is not drawn on screen')
  if (!(drawn.reply && drawn.order)) drawnWrong = true
  const okBubble = bubble >= 0
  const okReply = reply >= 0
  const after = okBubble && okReply && reply > bubble
  console.log(okBubble ? 'PASS the message shows as a bubble' : 'FAIL the message never showed')
  console.log(okReply ? 'PASS the reply to it is in the chat' : 'FAIL no reply containing the word')
  console.log(after ? 'PASS the reply comes after its bubble' : 'FAIL the reply is not after its bubble')
  failed = !(okBubble && okReply && after) || drawnWrong
} finally {
  await js(`${chat}.setModel(${JSON.stringify(savedModel)})`).catch(() => {})
  if (session) console.log('deleted chats:', await deleteTestChats(js, { ids: [session] }).catch(() => 0))
}
cdp.close()
process.exit(failed ? 1 : 0)
