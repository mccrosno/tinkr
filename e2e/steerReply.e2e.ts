// A message sent while Claude works: its bubble and Claude's reply to it must both show, in
// order (bubble, then the reply). Uses your real Claude Code login: one turn on Sonnet with
// a few short commands, a few cents. Start a second copy (`dev-second.ps1`), then:
//   bun e2e/steerReply.e2e.ts 9333        (slow commands)
//   bun e2e/steerReply.e2e.ts 9333 fast   (quick commands: the message arrives between calls)
//   bun e2e/steerReply.e2e.ts 9333 fast high   (and an effort level, for thinking)
//
// The chat is asked to run a few slow commands; while it does, a message is queued that asks
// for a reply in words before the next command. Then the rows of the chat are read back.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { connect, deleteTestChats, sleep } from './cdp'

const cdp = await connect(Number(process.argv[2] ?? 9222))
const js = <T = unknown>(expr: string) => cdp.evaluate<T>(expr)
const chat = `window.__tinkr.pinia._s.get('chat')`
const WORD = 'PINEAPPLE'
const THINK = process.argv[5] === 'think'
const STEER = THINK
  ? `While you work: before your next command, answer in two or three sentences of plain text whether a short loop variable is better named count or n, and why. Put the word ${WORD} in your answer.`
  : `While you work: before your next command, write one sentence in words that contains the word ${WORD}.`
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
  await js(`${chat}.send(${JSON.stringify(STEER)})`)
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
  // The first reply text after the bubble: with a reasoning question the keyword is not always in it.
  const reply = list.findIndex((r, i) => i > bubble && bubble >= 0 && r.role === 'assistant' && r.text.trim().length > 0 && (THINK || r.text.toUpperCase().includes(WORD)))
  console.log('\nbubble at', bubble, 'reply at', reply)
  // What Claude Code recorded for the same turn: the blocks after the steered message.
  const found = readdirSync(join(homedir(), '.claude', 'projects'))
    .map((d) => join(homedir(), '.claude', 'projects', d, `${session}.jsonl`))
    .find((f) => existsSync(f))
  if (found) {
    const recorded = readFileSync(found, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    const at = recorded.findIndex((r) => JSON.stringify(r).includes('While you work'))
    const kinds: string[] = []
    for (const r of recorded.slice(at + 1, at + 14)) {
      const c = r.message?.content
      if (r.type === 'assistant' && Array.isArray(c)) kinds.push(...c.map((b: { type: string; text?: string; thinking?: string }) => (b.type === 'text' ? `text(${(b.text ?? '').length})` : b.type === 'thinking' ? `thinking(${(b.thinking ?? '').length})` : b.type)))
      if (kinds.includes('tool_use')) break
    }
    console.log('recorded after the message:', kinds.join(', '))
    console.log('the note reached the model:', JSON.stringify(recorded[at]).includes('thinking is not shown'), '/', recorded.some((r) => JSON.stringify(r).includes('thinking is not shown')))
    for (const r of recorded.slice(at + 1, at + 14))
      for (const b of Array.isArray(r.message?.content) ? r.message.content : [])
        if (b.type === 'thinking' && b.thinking) console.log('thinking text:', JSON.stringify(b.thinking))
  }
  // What is drawn: the reply's own opening words must be on screen, after the bubble.
  const opening = (list[reply]?.text ?? '').replace(/[^\w ]/g, '').split(' ').slice(0, 4).join(' ')
  const drawn = await js<{ reply: boolean; bubble: boolean; order: boolean }>(`(() => {
    const t = document.body.innerText.replace(/[^\\w\\s]/g, '')
    const b = t.indexOf('While you work')
    const r = t.indexOf(${JSON.stringify(opening)}, b + 20)
    return { bubble: b >= 0, reply: r >= 0, order: b >= 0 && r > b }
  })()`)
  console.log('drawn:', JSON.stringify(drawn), 'looking for', JSON.stringify(opening))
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
