import { describe, expect, test } from 'bun:test'
import { MARK_LETTER, MARK_PANES } from '../src/theme/mark'
import { SYSTEM_THEME, themeVars } from '../src/theme/apply'
import { resolveTransparency } from '../src/theme/transparency'

describe('the mark', () => {
  test('the fixed icons are the same drawing', async () => {
    const svg = await Bun.file(new URL('../src-tauri/icons/icon.svg', import.meta.url)).text()
    for (const path of [MARK_LETTER, ...MARK_PANES]) expect(svg).toContain(`d="${path}"`)
  })

  test("its tile keeps the theme's solid background when panels are see-through", () => {
    const theme = { ...SYSTEM_THEME, id: 't', kind: 'dark' as const, tokens: { bg: '#123456' }, translucency: 0.5 }
    const through = themeVars(theme, () => '', false, { ...resolveTransparency(theme, { panel: {} }, []), panels: 0.5 })
    expect(through.vars['--tk-solid-bg']).toBe('#123456')
    expect(through.vars['--tk-bg']).not.toBe('#123456')
  })
})
