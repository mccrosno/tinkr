import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BUILT_IN_COMPONENTS } from '../src/kit/components'
import { renderTkTypes } from '../src/kit/tkTypes'

test('src/kit/tk.generated.ts matches the built-in components (run `bun scripts/genTkTypes.ts` after changing one)', () => {
  const file = readFileSync(join(import.meta.dir, '..', 'src', 'kit', 'tk.generated.ts'), 'utf8')
  expect(file).toBe(renderTkTypes(BUILT_IN_COMPONENTS))
})

test('every component with a v-model names a prop and event it has', () => {
  for (const def of BUILT_IN_COMPONENTS) {
    if (!def.vmodel) continue
    expect(def.props?.[def.vmodel.prop]).toBeDefined()
    expect(def.events).toContain(def.vmodel.event)
  }
})
