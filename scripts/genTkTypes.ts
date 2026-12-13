// Writes src/kit/tk.generated.ts: the props of Tinkr's own components, typed, for <Tk> in
// Vue views. Run `bun scripts/genTkTypes.ts` after changing a built-in component's props or
// events; test/tkTypes.test.ts fails until you do.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BUILT_IN_COMPONENTS } from '../src/kit/components'
import { renderTkTypes } from '../src/kit/tkTypes'

const out = join(import.meta.dir, '..', 'src', 'kit', 'tk.generated.ts')
writeFileSync(out, renderTkTypes(BUILT_IN_COMPONENTS))
console.log(`wrote ${out}`)
