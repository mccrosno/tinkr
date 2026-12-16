import { connect, sleep } from './cdp'

// Renders a set of flows in the dev copy and saves each as flows/<prefix><name>.png.
// usage: bun e2e/_shots.ts <prefix> [only-name ...]
const prefix = process.argv[2] ?? 'm-'
const only = process.argv.slice(3)
const BIG = `group: Customer | Place order | Pay | Receive package | Review the order
group: Shop | Validate cart | Stock available? | Apply discount code | Send confirmation email
group: Payments | Charge card | Payment gateway | Payment approved? | Refund
group: Warehouse | Pick and pack | Ship
start: Place order
end: Review the order
decision: Stock available?
decision: Payment approved?
Place order -> Validate cart -> Stock available?
Stock available? ->|yes| Apply discount code
Stock available? ->|no, offer a back-order and tell them| Place order
Apply discount code -> Pay -> Charge card
Charge card ->|request| Payment gateway
Payment gateway ->|response| Charge card
Charge card -> Payment approved?
Payment approved? ->|yes| Send confirmation email
Payment approved? ->|no, ask for another card| Pay
Send confirmation email -> Pick and pack -> Ship
Ship ->|tracking number sent by email| Receive package
Receive package -> Review the order
Receive package ->|damaged| Refund
Refund ->|money back in 3 days| Review the order`


const CICD = `group: Developer | Push commit | Open pull request | Merge to main
group: CI | Run unit tests | Build image | Run integration tests | Tests green?
group: Release | Deploy to staging | Smoke test | Approve release | Deploy to production | Roll back
start: Push commit
end: Deploy to production
decision: Tests green?
Push commit -> Open pull request -> Run unit tests -> Build image -> Run integration tests -> Tests green?
Tests green? ->|yes| Merge to main
Tests green? ->|no, fix and push again| Push commit
Merge to main -> Deploy to staging -> Smoke test -> Approve release
Approve release -> Deploy to production
Smoke test ->|failed| Roll back
Deploy to production ->|errors spike| Roll back`
const SUPPORT = `group: Customer | Submit ticket | Reply with details | Confirm fix
group: Support | Triage | Known issue? | Send help article | Assign engineer | Ask for details
group: Engineering | Reproduce bug | Write fix | Code review | Ship fix
start: Submit ticket
end: Confirm fix
decision: Known issue?
decision: Code review
Submit ticket -> Triage -> Known issue?
Known issue? ->|yes| Send help article -> Confirm fix
Known issue? ->|no| Ask for details -> Reply with details -> Assign engineer
Assign engineer -> Reproduce bug -> Write fix -> Code review
Code review ->|approved| Ship fix -> Confirm fix
Code review ->|changes requested| Write fix`
const SIGNUP = `start: Visit site
end: Dashboard
decision: Has account?
decision: Email verified?
Visit site -> Has account?
Has account? ->|yes| Log in -> Dashboard
Has account? ->|no| Fill signup form -> Send verification email -> Email verified?
Email verified? ->|yes| Choose plan -> Dashboard
Email verified? ->|no, resend after 10 min| Send verification email`
const AGENT = `group: Agent | Read request | Plan steps | Pick a tool | Write answer
group: Tools | Search the web | Run code | Read file
group: Safety | Safe to run? | Ask the user
start: Read request
end: Write answer
decision: Safe to run?
decision: Enough to answer?
Read request -> Plan steps -> Pick a tool
Pick a tool -> Search the web
Pick a tool -> Read file
Pick a tool -> Safe to run?
Safe to run? ->|yes| Run code
Safe to run? ->|no| Ask the user -> Pick a tool
Search the web -> Enough to answer?
Read file -> Enough to answer?
Run code -> Enough to answer?
Enough to answer? ->|yes| Write answer
Enough to answer? ->|no, try something else| Plan steps`

type Job = { name: string; source: string; scheme?: 'dark' | 'light'; crop?: { x: number; y: number; w: number; h: number }; scale?: number; crossing?: string }
const THREE = 'A -> D\nA -> E\nB -> D\nB -> E\nC -> D\nC -> E'
const LONG = Array.from({ length: 14 }, (_, i) => `Step ${i + 1}`).join(' -> ') + '\nStep 3 -> Side a -> Step 6\nStep 9 ->|retry| Step 7\nStep 11 -> Side b -> Step 13'
const jobs: Job[] = [
  { name: 'z-long', source: LONG },
  { name: 'z-long-light', source: LONG, scheme: 'light' },
  ...['break', 'hop', 'square', 'plain'].map((crossing) => ({ name: `y-${crossing}`, source: THREE, crossing, crop: { x: 0, y: 0, w: 560, h: 190 }, scale: 2 })),
  { name: 'k-knot-dark', source: 'A -> C\nA -> D\nB -> C\nB -> D', crop: { x: 0, y: 0, w: 560, h: 150 }, scale: 2 },
  { name: 'k-knot-light', source: 'A -> C\nA -> D\nB -> C\nB -> D', scheme: 'light', crop: { x: 0, y: 0, w: 560, h: 150 }, scale: 2 },
  { name: 'k-three', source: 'A -> D\nA -> E\nB -> D\nB -> E\nC -> D\nC -> E', crop: { x: 0, y: 0, w: 560, h: 170 }, scale: 2 },
  { name: '1-full-dark', source: BIG },
  { name: 'r-cicd', source: CICD },
  { name: 'r-support', source: SUPPORT },
  { name: 'r-signup', source: SIGNUP },
  { name: 'r-agent', source: AGENT },
  { name: 'r-cicd-light', source: CICD, scheme: 'light' },
  { name: '2-full-light', source: BIG, scheme: 'light' },
  { name: '3-zoom-top', source: BIG, crop: { x: 0, y: 30, w: 560, h: 480 }, scale: 2 },
  { name: '4-zoom-payments', source: BIG, crop: { x: 0, y: 440, w: 740, h: 330 }, scale: 2 },
  { name: '5-right', source: 'direction: right\n' + BIG },
  {
    name: '6-small-loop',
    source: `start: Order\nOrder -> Check stock\ndecision: Check stock\nCheck stock ->|in stock| Ship it\nCheck stock ->|out of stock| Order`,
  },
  {
    name: '7-small-retry',
    source: `Charge card -> Approved?\ndecision: Approved?\nApproved? ->|yes| Done\nApproved? ->|no, try another card| Charge card`,
  },
  {
    name: '8-two-way',
    source: `Agent ->|ask| Tool\nTool ->|result| Agent\nAgent -> Reply`,
  },
  {
    name: '9-two-way-and-next',
    source: `Charge card ->|request| Gateway\nGateway ->|response| Charge card\nCharge card -> Approved?\ndecision: Approved?\nApproved? ->|yes| Done\nApproved? ->|no| Charge card`,
  },
]

const c = await connect(9333)
await c.send('Page.reload', {})
await sleep(9000)
await c.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 2200, deviceScaleFactor: 1, mobile: false })
let id = 990000
for (const job of jobs) {
  if (only.length && !only.includes(job.name)) continue
  // A different style must not be answered from a cached layout of the same text.
  const text = 'Flow:\n\n```flow\n' + job.source + '\n'.repeat(1 + (job.crossing ? ['break', 'hop', 'square', 'plain'].indexOf(job.crossing) : 0)) + '```'
  // The page reloads when files change under it (other work in this tree): wait for it to come back.
  for (let tries = 0; tries < 6 && !(await c.evaluate<boolean>(`typeof window.__tinkr !== 'undefined'`).catch(() => false)); tries++) {
    await c.send('Page.reload', {}).catch(() => {})
    await sleep(9000)
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 2200, deviceScaleFactor: 1, mobile: false })
  }
  // The module as the app loaded it (Vite adds a timestamp to the address once a file has changed).
  // Through the real setting: the message body applies it from there whenever it is drawn.
  await c.evaluate(`window.__tinkr.pinia._s.get('settings').setAppValue('chat.flowCrossing', ${JSON.stringify(job.crossing ?? 'break')})`)
  await c.evaluate(`window.__tinkr.pinia._s.get('chat').newChat()`)
  await sleep(700)
  await c.evaluate(`(() => { const s = window.__tinkr.pinia._s.get('chat'); s.messages.push({ id: ${++id}, role: 'user', text: 'x' }, { id: ${++id}, role: 'assistant', text: ${JSON.stringify(text)} }) })()`)
  await sleep(2500)
  await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: job.scheme ?? 'dark' }] })
  await sleep(1200)
  await c.evaluate(`(() => { const x=document.querySelector('[data-tk-part="chat.composer"]'); if(x) x.style.display='none' })()`)
  if (!(await c.evaluate<boolean>(`!!document.querySelector('section.reply-block')`))) {
    console.log(job.name, 'NO CARD', await c.evaluate<string>(`document.body.innerText.slice(-200).split(String.fromCharCode(10)).join(' ')`))
    continue
  }
  await c.evaluate(`document.querySelector('section.reply-block').scrollIntoView({block:'start'})`)
  await sleep(600)
  const r = await c.evaluate<any>(`(() => { const b=document.querySelector('section.reply-block').getBoundingClientRect(); return {x:b.x,y:b.y,w:b.width,h:b.height} })()`)
  const clip = job.crop
    ? { x: r.x + job.crop.x, y: r.y + job.crop.y, width: job.crop.w, height: job.crop.h, scale: job.scale ?? 1 }
    : { x: r.x, y: r.y, width: r.w, height: Math.min(r.h, 2100), scale: job.scale ?? 1 }
  const shot = await c.send('Page.captureScreenshot', { format: 'png', clip })
  await Bun.write(`C:/Users/mcrosno/tinkr-dev-330/flows/${prefix}${job.name}.png`, Buffer.from(shot.result.data, 'base64'))
  console.log(job.name, Math.round(r.w), Math.round(r.h))
}
await c.send('Emulation.setEmulatedMedia', { features: [] })
await c.send('Emulation.clearDeviceMetricsOverride')
process.exit(0)
