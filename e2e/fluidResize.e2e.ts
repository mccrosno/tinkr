// Resizing panels in the real window with real mouse events (CDP Input.dispatchMouseEvent):
// a drag from where two sashes meet moves both, a drag along one sash that then turns
// the other way moves the sash it meets, and a straight drag still moves only its own.
// Run the dev copy (dev-second.ps1), then:   bun e2e/fluidResize.e2e.ts 9333
// It resets the layout to the Agent preset at the end.

import { connect, sleep } from './cdp'

const cdp = await connect(Number(process.argv[2] ?? 9222))
const js = <T = unknown>(expr: string) => cdp.evaluate<T>(expr)
const pass = (s: string) => console.log('PASS', s)
const mouse = (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', x: number, y: number) =>
  cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: type === 'mouseMoved' ? 0 : 1 })
async function drag(from: { x: number; y: number }, steps: { x: number; y: number }[]) {
  await mouse('mouseMoved', from.x, from.y)
  await mouse('mousePressed', from.x, from.y)
  for (const p of steps) {
    await mouse('mouseMoved', p.x, p.y)
    await sleep(30)
  }
  await mouse('mouseReleased', steps.at(-1)!.x, steps.at(-1)!.y)
  await sleep(100)
}
/** Every card's box in window coordinates, and the sashes and corner spots. */
const look = () =>
  js<{ cards: Record<string, number[]>; sashes: { dir: string; x: number; y: number; w: number; h: number }[]; corners: { x: number; y: number }[] }>(`(() => {
    const r = (el) => { const b = el.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)] }
    const cards = {}
    for (const c of document.querySelectorAll('.tk-card')) cards[c.dataset.card] = r(c)
    const sashes = [...document.querySelectorAll('.tk-sash')].map((s) => { const b = s.getBoundingClientRect(); return { dir: s.classList.contains('row') ? 'row' : 'column', x: b.left, y: b.top, w: b.width, h: b.height } })
    const corners = [...document.querySelectorAll('.tk-corner')].map((s) => { const b = s.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })
    return { cards, sashes, corners }
  })()`)

await js(`location.reload()`)
await sleep(2000)
await js(`window.__tinkr.pinia._s.get('layout').switchTo('agent'); window.__tinkr.pinia._s.get('layout').reset()`)
await sleep(300)
await js(`window.__tinkr.pinia._s.get('layout').show('terminal')`)
await sleep(500)
let s = await look()
if (!s.corners.length) throw new Error('no junctions in this layout: ' + JSON.stringify(s.sashes))
pass(`${s.corners.length} corner spot(s) found where sashes meet`)

// 1. Press at a corner and drag diagonally: a vertical and a horizontal sash both move.
const c = s.corners[0]
const before = JSON.stringify(s.sashes.map((h) => [h.dir, Math.round(h.x), Math.round(h.y)]))
await drag(c, [{ x: c.x + 20, y: c.y - 20 }, { x: c.x + 60, y: c.y - 50 }])
s = await look()
const after = JSON.stringify(s.sashes.map((h) => [h.dir, Math.round(h.x), Math.round(h.y)]))
if (before === after) throw new Error('the corner drag moved nothing')
const moved = s.sashes.map((h, i) => [h.dir, JSON.parse(before)[i]] as const).filter(([, b], i) => b[1] !== Math.round(s.sashes[i].x) || b[2] !== Math.round(s.sashes[i].y))
if (!(moved.some(([d]) => d === 'row') && moved.some(([d]) => d === 'column'))) throw new Error('a corner drag should move one sash of each kind: ' + JSON.stringify(moved))
pass('a drag from the corner moved a sideways sash and an up-and-down sash together')

// 2. Turn within one drag: grab a sash on its line, go along it, then off it.
await js(`window.__tinkr.pinia._s.get('layout').switchTo('agent'); window.__tinkr.pinia._s.get('layout').reset()`)
await js(`window.__tinkr.pinia._s.get('layout').show('terminal')`)
await sleep(400)
s = await look()
const [j] = s.corners
const vertical = s.sashes.filter((h) => h.dir === 'row').sort((a, b) => Math.abs(a.x + a.w / 2 - j.x) - Math.abs(b.x + b.w / 2 - j.x))[0]
const horizontal = s.sashes.filter((h) => h.dir === 'column').sort((a, b) => Math.abs(a.y + a.h / 2 - j.y) - Math.abs(b.y + b.h / 2 - j.y))[0]
const x0 = Math.round(vertical.x)
const y0 = Math.round(horizontal.y)
// Press the vertical sash 60px from the meeting, so it is not a corner press.
const press = { x: vertical.x + vertical.w / 2, y: j.y - 60 }
await drag(press, [{ x: press.x - 40, y: press.y }, { x: press.x - 40, y: press.y + 30 }, { x: press.x - 40, y: press.y + 70 }])
s = await look()
const v2 = s.sashes.find((h) => h.dir === 'row' && Math.abs(h.x - (x0 - 40)) < 3)
const h2 = s.sashes.find((h) => h.dir === 'column' && Math.abs(h.y - (y0 + 40)) < 3) // it starts following at the 30px step, so it moves the 40px after that
if (!v2) throw new Error('the sideways sash did not follow its own line: ' + JSON.stringify(s.sashes))
if (!h2) throw new Error('the up-and-down sash did not follow once the pointer left the line: ' + JSON.stringify(s.sashes) + ' wanted ' + (y0 + 40))
pass('dragging sideways then down moved the first sash, and then the one it meets')

// 3. A straight drag still moves only its own sash.
const hs = s.sashes.filter((h) => h.dir === 'column')[0]
const ys = hs.y
const others = JSON.stringify(s.sashes.filter((h) => h.dir === 'row').map((h) => Math.round(h.x)))
await drag({ x: hs.x + hs.w - 80, y: hs.y + hs.h / 2 }, [{ x: hs.x + hs.w - 82, y: hs.y + hs.h / 2 - 20 }, { x: hs.x + hs.w - 83, y: hs.y + hs.h / 2 - 50 }])
s = await look()
if (Math.abs(s.sashes.filter((h) => h.dir === 'column')[0].y - (ys - 50)) > 3) throw new Error('the straight drag did not move its sash: from ' + ys + ' to ' + s.sashes.filter((h) => h.dir === 'column')[0].y + ' (wanted ' + (ys - 50) + ')')
if (others !== JSON.stringify(s.sashes.filter((h) => h.dir === 'row').map((h) => Math.round(h.x)))) throw new Error('a nearly straight drag moved the other sash')
pass('a straight drag, with a little wobble, moved only its own sash')

await js(`window.__tinkr.pinia._s.get('layout').reset()`).catch(() => {})
cdp.close()
