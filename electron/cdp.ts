// Tiny CDP helper for the spike: bun spikes/electron/cdp.ts <port> '<js expression>' [shot.png]
const [port, expr, shot] = process.argv.slice(2)
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
const t = targets.find((x: any) => x.type === 'page' && /^(tinkr-app:|http:\/\/localhost:1420)/.test(x.url)) ?? targets.find((x: any) => x.type === 'page')
const ws = new WebSocket(t.webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))
let id = 0; const pending = new Map<number, (v: any) => void>()
ws.onmessage = (m) => { const d = JSON.parse(String(m.data)); pending.get(d.id)?.(d); pending.delete(d.id) }
const send = (method: string, params: any = {}) => new Promise<any>((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })) })
const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
console.log(JSON.stringify(r.result?.result?.value ?? r.result))
if (shot) { const s = await send('Page.captureScreenshot', { format: 'png' }); await Bun.write(shot, Buffer.from(s.result.data, 'base64')) }
process.exit(0)
