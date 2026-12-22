// A real agent opening panels with change_layout, in the running window, over CDP. Uses your
// real Claude Code login: two short turns on Sonnet (Haiku has no tool search), about 20 cents.
// Start a second copy with its own config (`dev-second.ps1`, DevTools port 9333), then:
//   bun e2e/agentPanelsLive.e2e.ts 9333
//
// Covers: asked to open a panel, the agent's change_layout `show` docks it (it does not
// float), in a layout of the chat's own; asked to open one for every chat, the card has the
// "Only in this chat" box, and with it unticked the panel lands in the shared layout.
// The chat it makes is deleted and the layout put back.

import { connect, deleteTestChats, sleep } from './cdp'

const cdp = await connect(Number(process.argv[2] ?? 9222))
const js = <T = unknown>(expr: string) => cdp.evaluate<T>(expr)
const store = (name: string) => `window.__tinkr.pinia._s.get('${name}')`
const chat = store('chat')
const layout = store('layout')
const failures: string[] = []
function check(label: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : ` ${detail}`}`)
  if (!ok) failures.push(label)
}
async function until(label: string, expr: string, timeoutMs = 20_000) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    if (await js<boolean>(expr)) return
    await sleep(150)
  }
  throw new Error('timed out waiting for: ' + label)
}

/** Run a turn, answering the layout cards: `untick` takes the "Only in this chat" tick off first. */
async function turn(text: string, untick: boolean) {
  await js(`${chat}.send(${JSON.stringify(text)})`)
  const t0 = Date.now()
  const seen: string[] = []
  while (await js<boolean>(`${chat}.busy`)) {
    if (Date.now() - t0 > 240_000) throw new Error('the turn did not finish')
    const cards = await js<string>(`(() => {
      const c = ${chat}
      const out = []
      for (const m of c.messages) {
        const p = m.permission
        if (p?.state !== 'pending') continue
        out.push(JSON.stringify({ app: p.appChange?.layoutScope ?? null, tool: m.tool?.name ?? null }))
        if (${untick} && p.appChange?.layoutScope) p.onlyHere = false
        c.respondToPermission(p.requestId, 'allow')
      }
      return JSON.stringify(out)
    })()`)
    seen.push(...(JSON.parse(cards) as string[]))
    await sleep(300)
  }
  return seen.map((s) => JSON.parse(s) as { app: boolean | null; tool: string | null })
}

await until('agent ready', `!!window.__tinkr && ${chat}.cli?.state === 'ok' && ${chat}.models.length > 0 && !${chat}.busy`, 60_000)
await until('layout ready', `!!${layout}?.view?.()`, 60_000)
const savedModel = await js<string>(`${chat}.model`)
const savedDraft = await js<string>(`${chat}.draft`)
let session: string | null = null
try {
  await js(`${layout}.setOwnLayout(false); ${chat}.draft = ''; ${chat}.newChat(); ${chat}.setModel('sonnet')`)
  for (const p of ['tasks', 'settings']) if ((await js<string>(`${layout}.state(${JSON.stringify(p)})`)) !== 'closed') await js(`${layout}.close(${JSON.stringify(p)})`)

  // 1. Open a panel.
  const first = await turn('Use the change_layout tool to open the Tasks panel (panel id "tasks"). Do nothing else, then reply "done".', false)
  session = await js<string | null>(`${chat}.sessionId`)
  const called = await js<{ name: string; status: string; error?: boolean }[]>(
    `JSON.parse(JSON.stringify(${chat}.messages.filter(m => m.tool?.name?.includes('change_layout')).map(m => ({ name: m.tool.name, status: m.tool.status }))))`,
  )
  check('the agent called change_layout', called.length > 0, JSON.stringify(called))
  check('Tasks is open', (await js<string>(`${layout}.state('tasks')`)) === 'open')
  check('it was docked, not floated', !(await js<string[]>(`${layout}.floats.map(f => f.panel)`)).includes('tasks'))
  check('the chat keeps a layout of its own now', await js<boolean>(`${layout}.hasOwnLayout`))
  check('the panel is this chat\'s only (not in the shared layout)', (await js<string>(`${layout}.scopeOf('tasks')`)) === 'chat')
  check('no "every chat" card was shown for a plain open', !first.some((c) => c.app), JSON.stringify(first))

  // 2. For every chat, with the box unticked.
  const second = await turn('Now use change_layout to open the Settings panel (panel id "settings") for EVERY chat, with scope "window". Do nothing else, then reply "done".', true)
  check('an "every chat" card was shown', second.some((c) => c.app), JSON.stringify(second))
  check('Settings is open', (await js<string>(`${layout}.state('settings')`)) === 'open')
  check('Settings is in the shared layout (unticked box)', (await js<string>(`${layout}.scopeOf('settings')`)) === 'shared', await js<string>(`${layout}.scopeOf('settings')`))
  check('Settings is docked, not floating', !(await js<string[]>(`${layout}.floats.map(f => f.panel)`)).includes('settings'))
} finally {
  await js(`(() => { for (const p of ['tasks', 'settings']) try { ${layout}.close(p) } catch {} ; ${layout}.setOwnLayout(false); for (const p of ['tasks', 'settings']) try { ${layout}.close(p) } catch {}; ${chat}.setModel(${JSON.stringify(savedModel)}); ${chat}.draft = ${JSON.stringify(savedDraft)} })()`).catch(() => {})
  if (session) console.log('deleted chats:', await deleteTestChats(js, { ids: [session] }).catch(() => 0))
}
console.log(failures.length ? `\n${failures.length} failed` : '\nall passed')
cdp.close()
process.exit(failures.length ? 1 : 0)
