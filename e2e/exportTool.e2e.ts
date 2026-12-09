// A real Claude turn makes a project, adds a file and a folder from outside the open folder,
// moves itself in, and exports the project and itself with export_zip. The script allows the
// permission cards, then opens the two zips. Uses your real Claude Code login: one short
// Haiku turn. Run the dev copy (dev-second.ps1), then:
//   bun e2e/exportTool.e2e.ts 9333
// It deletes only what it made.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { connect, sleep } from './cdp'

const cdp = await connect(Number(process.argv[2] ?? 9222))
const js = <T = unknown>(expr: string) => cdp.evaluate<T>(expr)
const chat = `window.__tinkr.pinia._s.get('chat')`
const ws = `window.__tinkr.pinia._s.get('workspace')`
const pass = (s: string) => console.log('PASS', s)
const NAME = 'Export check (e2e)'

const dir = mkdtempSync(join(tmpdir(), 'tinkr-export-'))
const folder = join(dir, 'game')
mkdirSync(folder)
const file = join(dir, 'design.md')
writeFileSync(file, '# The design\nJump high.\n')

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
await js(`${chat}.newChat()`)
const savedModel = await js<string>(`${chat}.model`)
const savedEffort = await js<string | null>(`${chat}.effort`)
let session: string | null = null
try {
  await js(`${chat}.setModel('haiku'); ${chat}.setEffort('low')`)
  await js(
    `${chat}.draft = ${JSON.stringify(
      `This is a test of Tinkr's tools; I am asking you to make these changes. Do the steps in order and don't use other tools. 1) change_project op create, name "${NAME}", text "A test About". 2) change_project op add_file, project "${NAME}", path "${file}". 3) change_project op add_folder, project "${NAME}", folder "${folder}". 4) change_project op move_chat, project "${NAME}" (leave chat_id out). 5) export_zip with project "${NAME}" and path "${dir}". 6) export_zip with only path "${dir}". Then reply with one line: DONE, or the first error.`,
    )}`,
  )
  for (let i = 0; i < 30 && !(await js<boolean>(`!!document.querySelector('.composer [data-testid=send]')`)); i++) await sleep(100)
  await js(`document.querySelector('.composer [data-testid=send]').click()`)

  const t1 = Date.now()
  while (Date.now() - t1 < 240_000) {
    const cards = await js<{ requestId: string; toolName: string; summary: string }[]>(
      `${chat}.messages.filter((m) => m.permission?.state === 'pending').map((m) => ({ requestId: m.permission.requestId, toolName: m.permission.toolName, summary: m.permission.summary }))`,
    )
    for (const c of cards) {
      console.log('CARD', c.toolName, '|', c.summary.replace(/\n+/g, ' / '))
      await js(`${chat}.respondToPermission(${JSON.stringify(c.requestId)}, 'allow')`)
    }
    if (await js<boolean>(`!${chat}.activeTurnId && ${chat}.messages.some((m) => m.role === 'assistant' && m.done)`)) break
    await sleep(300)
  }
  session = await js<string | null>(`${chat}.sessionId`)
  console.log('TOOLS', await js(`${chat}.messages.filter((m) => m.tool).map((m) => m.tool.name + ' -> ' + m.tool.status + ' ' + String(m.tool.result ?? '').slice(0, 300))`))
  console.log('REPLY', await js(`[...${chat}.messages].reverse().find((m) => m.role === 'assistant' && m.text)?.text ?? ''`))

  const project = unzipSync(readFileSync(join(dir, `${NAME}.zip`)))
  console.log('PROJECT ZIP', Object.keys(project))
  if (strFromU8(project['files/design.md']!) !== readFileSync(file, 'utf8')) throw new Error('the added file differs')
  if (!strFromU8(project['project.md']!).includes('A test About')) throw new Error('the About is missing')
  if (!Object.keys(project).some((n) => /^chats\/.+\/chat\.md$/.test(n))) throw new Error('no chat in the project zip')
  pass('the project zip has the About, the file and the chat')

  const { readdirSync } = await import('node:fs')
  const own = readdirSync(dir).find((n) => n.endsWith('.zip') && n !== `${NAME}.zip`)
  if (!own) throw new Error('the chat was not exported')
  const one = unzipSync(readFileSync(join(dir, own)))
  console.log('CHAT ZIP', own, Object.keys(one))
  console.log(strFromU8(one['chat.md']!).slice(0, 900))
  pass('the chat zip is there')
} finally {
  await js(`(async () => {
    const mod = await import('/src/app/chatProjects.ts')
    for (const p of mod.chatProjects.all()) if (p.name === ${JSON.stringify(NAME)}) await mod.chatProjects.delete(p.id)
  })()`).catch((e) => console.log('cleanup', String(e)))
  if (session) await js(`${chat}.deleteChat(${JSON.stringify(session)})`).catch(() => {})
  await js(`${chat}.setModel(${JSON.stringify(savedModel)}); ${chat}.setEffort(${JSON.stringify(savedEffort)})`).catch(() => {})
  rmSync(dir, { recursive: true, force: true })
  cdp.close()
}
process.exit(0)
