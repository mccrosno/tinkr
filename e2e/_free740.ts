import { layoutFlow, layoutFree, mergePairs } from '../src/chat/blocks/flowLayout'
import { parseFlow } from '../src/chat/blocks/flowModel'
const text = await Bun.file('test/flowLayout.test.ts').text()
const src = text.match(/const ORDER = `([\s\S]*?)`/)![1]!
const turns = (l: any) => l.edges.reduce((s: number, e: any) => s + Math.max(0, e.points.length - 2), 0)
for (const w of [700, 720, 740, 760, 800, 900, 1000]) {
  const f = mergePairs(parseFlow(src))
  const free = layoutFree(f, w)
  const whole = layoutFlow(parseFlow(src), w)
  console.log(w, 'free', free ? `${Math.round(free.height)} t${turns(free)}` : 'null', '| chosen', Math.round(whole.height), 't' + turns(whole))
}
