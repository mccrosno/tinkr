import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { registerSkin, skinNames, skinRule } from '../src/chat/blocks/skins'
import { applyStyling, takeStyling } from '../src/chat/blocks/styling'
import { skinRegistry } from '../src/kit/skin/registry'
import { installDom } from './dom'

let dom: ReturnType<typeof installDom>
/** The fake DOM has no constructable style sheets: this one remembers the CSS it is given. */
const held: string[] = []
class FakeSheet {
  cssRules = []
  replaceSync(text: string) {
    held.push(text)
  }
}
beforeAll(() => {
  dom = installDom()
  ;(globalThis as any).CSSStyleSheet = FakeSheet
})
afterAll(() => {
  delete (globalThis as any).CSSStyleSheet
  dom.uninstall()
})

const skin = { name: 'blood', colors: { surface: '#200', accent: 'crimson' }, scheme: 'dark' as const, css: '.x { color: red }' }
const OLD_RULE = '[data-tk-skin="blood"] { --tk-surface: #200; --tk-accent: crimson; color-scheme: dark; }'

function dress(source: string, kind = 'chart') {
  const frame = document.createElement('div')
  frame.dataset.tkKind = kind
  const host = document.createElement('div')
  frame.append(host)
  document.body.append(frame)
  const undo = applyStyling(takeStyling(source), frame, host, () => {})
  return { frame, host, undo }
}

afterEach(() => {
  skinRegistry.setUser({})
  skinRegistry.setTheme({})
  skinRegistry.setSafeMode(false)
})

describe('card skins on the registry', () => {
  test('the alias registers a colour-only skin for card:*', () => {
    const added = registerSkin('p', skin)
    const def = skinRegistry.skin('card:*', 'p.blood')!
    expect(def.provider).toBe('plugin p')
    expect(def.colors).toEqual(skin.colors)
    expect(skinNames()).toContain('blood')
    added.dispose()
    expect(skinRegistry.skin('card:*', 'p.blood')).toBeUndefined()
    expect(skinNames()).not.toContain('blood')
  })

  test('the rule and the sheet keep the old format', () => {
    expect(skinRule(skin)).toBe(OLD_RULE)
    const added = registerSkin('p', skin)
    const sheet = [...document.head.querySelectorAll('style')].map((s) => s.textContent).join('\n')
    expect(sheet).toContain(OLD_RULE)
    added.dispose()
  })

  test('a skin: line finds the skin by short name and holds its css to the card', () => {
    const added = registerSkin('p', skin)
    const { frame, undo } = dress('skin: blood\nx')
    expect(frame.dataset.tkSkin).toBe('blood')
    expect(held).toEqual([skin.css])
    undo()
    expect(frame.dataset.tkSkin).toBeUndefined()
    added.dispose()
  })

  test('errors are unchanged', () => {
    expect(() => registerSkin('p', { name: 'Bad' })).toThrow("can't name a skin")
    expect(() => registerSkin('p', { name: 'ok', colors: { surface: 'red; } body { display: none' } })).toThrow("isn't a color")
    expect(() => registerSkin('p', { name: 'ok', colors: { nope: 'red' } } as never)).toThrow("isn't a color a skin sets")
    expect(() => registerSkin('p', { name: 'ok', font: 'a"' })).toThrow('font names')
    const added = registerSkin('p', skin)
    expect(() => registerSkin('q', skin)).toThrow('already')
    added.dispose()
  })

  test('a theme or user choice for card:* applies without a skin: line, and safe mode drops it', () => {
    const added = registerSkin('p', skin)
    skinRegistry.setTheme({ 'card:*': 'p.blood' })
    expect(dress('x').frame.dataset.tkSkin).toBe('blood')
    skinRegistry.setTheme({})
    expect(dress('x').frame.dataset.tkSkin).toBeUndefined()
    skinRegistry.setUser({ 'card:chart': 'p.blood' })
    expect(dress('x').frame.dataset.tkSkin).toBe('blood')
    expect(dress('x', 'table').frame.dataset.tkSkin).toBeUndefined()
    skinRegistry.setSafeMode(true)
    expect(dress('x').frame.dataset.tkSkin).toBeUndefined()
    expect(dress('skin: blood\nx').frame.dataset.tkSkin).toBeUndefined()
    added.dispose()
  })
})
