import { layoutFlow as nu } from '../src/chat/blocks/flowLayout'
import { layoutFlow as old } from 'C:/Users/mcrosno/tinkr-dev-330/old/flowLayout'
import { parseFlow } from '../src/chat/blocks/flowModel'

// The fixtures are read out of the test file so the two never drift.
const text = await Bun.file('test/flowLayout.test.ts').text()
const grab = (name: string) => text.match(new RegExp('const ' + name + ' = `([\\s\\S]*?)`'))![1]!
const LONG = Array.from({ length: 14 }, (_, i) => `Step ${i + 1}`).join(' -> ') + '\nStep 3 -> Side a -> Step 6\nStep 9 ->|retry| Step 7\nStep 11 -> Side b -> Step 13'
const F: Record<string, string> = {
  ORDER: grab('ORDER'),
  LONG,
  FULL_LOOP: grab('FULL_LOOP'),
  SHORT_LOOP: grab('SHORT_LOOP'),
  ONE_ROUND: grab('ONE_ROUND'),
  knot: 'A -> C\nA -> D\nB -> C\nB -> D',
  back: 'A -> B\nB -> A\nB -> C\nC -> A',
  skip: 'A -> B -> C -> D\nA -> E -> D\nA -> D',
}
const turns = (l: any) => l.edges.reduce((s: number, e: any) => s + Math.max(0, e.points.length - 2), 0)
for (const [name, src] of Object.entries(F)) {
  for (const w of [400, 760, 1100]) {
    const [a, b] = [old(parseFlow(src), w), nu(parseFlow(src), w)]
    if (a.list || b.list) {
      console.log(name, w, 'list', a.list, b.list)
      continue
    }
    console.log(name.padEnd(10), String(w).padEnd(5), `old ${Math.round(a.width)}x${Math.round(a.height)} turns ${turns(a)}`.padEnd(30), `new ${Math.round(b.width)}x${Math.round(b.height)} turns ${turns(b)}`)
  }
}
