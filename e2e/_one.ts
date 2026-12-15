import { layoutFlow, layoutFree, mergePairs } from '../src/chat/blocks/flowLayout'
import { parseFlow } from '../src/chat/blocks/flowModel'

const text = await Bun.file('test/flowLayout.test.ts').text()
const T = (l: any) => l.edges.reduce((s: number, e: any) => s + Math.max(0, e.points.length - 2), 0)
for (const name of ['ONE_ROUND', 'FULL_LOOP', 'SHORT_LOOP']) {
  const src = text.match(new RegExp('const ' + name + ' = `([\\s\\S]*?)`'))![1]!
  for (const w of [400, 760, 1100]) {
    const free = layoutFree(mergePairs(parseFlow(src)), w)
    const lay = layoutFlow(parseFlow(src), w, {}, false, false)
    const got = layoutFlow(parseFlow(src), w, {}, false)
    console.log(name, w, 'free', free ? `${Math.round(free.height)} t${T(free)}` : 'null', '| layered', `${Math.round(lay.height)} t${T(lay)}`, '| chosen', `${Math.round(got.height)} t${T(got)}`)
  }
}
