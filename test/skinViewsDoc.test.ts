// tinkr-views.md: written from the contracts, so every target, its version, ports, bundles
// and example are in it.

import { describe, expect, test } from 'bun:test'
import { SkinRegistry } from '../src/kit/skin/registry'
import { segmentedTarget } from '../src/kit/skin/targets/segmented'
import { stopTarget } from '../src/kit/skin/targets/stop'
import { titleBarTarget } from '../src/kit/skin/targets/titlebar'
import { viewsDoc } from '../src/kit/skin/viewsDoc'

describe('viewsDoc', () => {
  const r = new SkinRegistry({ log: () => {}, notify: () => {} })
  for (const t of [segmentedTarget, titleBarTarget, stopTarget]) r.addTarget(t as never)
  const doc = viewsDoc(r, 'Written by Tinkr.')

  test('a section per target with its contract version, in order', () => {
    expect(doc).toContain('<!-- Written by Tinkr. -->')
    const at = (id: string) => doc.indexOf(`## \`${id}\` (contract ${r.target(id)!.contract.version})`)
    expect(at('tk-segmented')).toBeGreaterThan(0)
    expect(at('tk-stop')).toBeGreaterThan(at('tk-segmented'))
    expect(at('view:titlebar')).toBeGreaterThan(at('tk-stop'))
  })

  test('protected and experimental targets say so; ports and bundles are listed', () => {
    const stop = doc.slice(doc.indexOf('## `tk-stop`'), doc.indexOf('## `view:titlebar`'))
    expect(stop).toContain('protected:')
    const bar = doc.slice(doc.indexOf('## `view:titlebar`'))
    expect(bar).toContain('experimental')
    expect(bar).toMatch(/Ports: .*`run`/)
    expect(bar).toMatch(/bundle \((required|optional)/)
  })

  test('the example shows bundles by key, without listeners', () => {
    expect(doc).toMatch(/"bundle [^"]+"/)
    expect(doc).not.toContain('"on":')
    expect(doc).toContain('"icon rail"')
  })
})
