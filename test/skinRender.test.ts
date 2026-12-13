// Skins drawn in a page (happy-dom): Orrery's ring for tk-segmented, through the kit, as a
// theme would apply it. Behaviour comes from the model whatever the skin draws.

import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { segmented } from '../src/kit/components/segmented'
import { templateSkin } from '../src/kit/skin/define'
import { skinRegistry } from '../src/kit/skin/registry'
import { installDom } from './dom'
import { newKit } from './kitHarness'

const orrery = (file: string) => readFileSync(join(import.meta.dir, '..', 'examples', 'themes', 'orrery', file), 'utf8')

let dom: ReturnType<typeof installDom>
beforeAll(() => void (dom = installDom()))
afterAll(() => dom.uninstall())

const disposers: (() => void)[] = []
afterEach(() => {
  for (const d of disposers.splice(0)) d()
  skinRegistry.setTheme({})
  skinRegistry.setUser({})
  skinRegistry.forgive()
})

function useRing(template = orrery('ring.html')) {
  const def = templateSkin(skinRegistry, { id: 'orrery.ring', target: 'tk-segmented', provider: 'theme user.orrery', contract: '1', template, file: 'ring.html', css: orrery('ring.css'), base: true })
  disposers.push(skinRegistry.register(def))
  skinRegistry.setTheme({ 'tk-segmented': 'orrery.ring' })
}

function make(props: Record<string, unknown>) {
  const { kit, logs } = newKit()
  kit.register('tk', true, segmented)
  const handle = kit.create('tk-segmented', props, 'me')
  document.body.append(handle.el)
  disposers.push(() => {
    handle.dispose()
    handle.el.remove()
  })
  return { handle, logs }
}

describe('Orrery ring (tk-segmented)', () => {
  test('draws a ring with the bundles on buttons, in a scope element with scoped CSS', () => {
    useRing()
    const { handle } = make({ options: ['a', 'b', 'c'], value: 'b', label: 'Pick' })
    const scope = handle.el.firstElementChild as HTMLElement
    expect(scope.className).toContain('tk-skin-orrery-ring')
    expect(scope.getAttribute('data-tk-skin')).toBe('orrery.ring')
    const ring = scope.querySelector('.orr-ring')!
    expect(ring.getAttribute('role')).toBe('radiogroup')
    expect(ring.getAttribute('aria-label')).toBe('Pick')
    expect((ring as HTMLElement).style.getPropertyValue('--n')).toBe('3')
    expect((ring as HTMLElement).style.getPropertyValue('--sel')).toBe('1')
    const buttons = [...ring.querySelectorAll('button.orr-opt')]
    expect(buttons.map((b) => b.getAttribute('data-value'))).toEqual(['a', 'b', 'c'])
    expect(buttons.map((b) => (b as HTMLElement).style.getPropertyValue('--i'))).toEqual(['0', '1', '2'])
    expect(buttons[1]!.getAttribute('aria-checked')).toBe('true')
    expect(buttons[0]!.getAttribute('type')).toBe('button')
    expect(ring.querySelector('.orr-needle')).not.toBeNull()
    const css = document.querySelector('style[data-tk-skin-css="tk-segmented orrery.ring"]')!.textContent!
    expect(css).toContain('@layer tinkr-skins')
    expect(css).toContain(':where(.tk-skin-orrery-ring.tk-skin-for-tk-segmented) .orr-opt')
  })

  test('clicks and arrow keys go through the model, and the ring is patched in place', () => {
    useRing()
    const seen: string[] = []
    const { handle } = make({ options: ['a', 'b', 'c'], value: 'a', onChange: (v: string) => seen.push(v) })
    const ring = handle.el.querySelector('.orr-ring') as HTMLElement
    const [a, b, c] = [...ring.querySelectorAll('button')] as HTMLButtonElement[]
    b!.click()
    expect(seen).toEqual(['b'])
    expect(b!.getAttribute('aria-checked')).toBe('true')
    expect(ring.style.getPropertyValue('--sel')).toBe('1')
    // The same elements: patched, not rebuilt.
    expect(ring.querySelectorAll('button')[1]).toBe(b!)
    b!.focus()
    b!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    expect(seen).toEqual(['b', 'c'])
    expect(document.activeElement).toBe(c!)
    c!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))
    expect(seen.at(-1)).toBe('a')
    expect(a!.tabIndex).toBe(0)
  })

  test('names show under the planets when the user asks for them', () => {
    useRing()
    document.documentElement.setAttribute('data-tk-controls', 'both')
    try {
      const { handle } = make({ options: [{ value: 'list', icon: 'M4 6h16' }, { value: 'grid', icon: 'M4 4h6v6H4z', title: 'Grid' }], value: 'list' })
      const names = [...handle.el.querySelectorAll('.orr-name')].map((n) => n.textContent)
      expect(names).toEqual(['list', 'Grid'])
      expect(handle.el.querySelectorAll('svg.orr-glyph').length).toBe(2)
    } finally {
      document.documentElement.removeAttribute('data-tk-controls')
    }
  })

  test('more than 8 options are drawn by Tinkr\'s own skin inside the ring\'s scope (<tk-base>)', () => {
    useRing()
    const { handle } = make({ options: Array.from({ length: 12 }, (_, i) => `o${i}`), value: 'o3' })
    const scope = handle.el.firstElementChild as HTMLElement
    expect(scope.getAttribute('data-tk-skin')).toBe('orrery.ring')
    expect(scope.querySelector('.orr-ring')).toBeNull()
    expect(scope.querySelector('.tk-skin-base .tk-seg')).not.toBeNull()
    expect(scope.querySelectorAll('.tk-seg-opt').length).toBe(12)
  })

  test('the skin prop asks for a skin for one control; "default" asks for Tinkr\'s', () => {
    useRing()
    skinRegistry.setTheme({})
    const { handle } = make({ options: ['a', 'b'], value: 'a', skin: 'orrery.ring' })
    expect(handle.el.querySelector('.orr-ring')).not.toBeNull()
    skinRegistry.setTheme({ 'tk-segmented': 'orrery.ring' })
    const plain = make({ options: ['a', 'b'], value: 'a', skin: 'default' })
    expect(plain.handle.el.querySelector('.tk-seg')).not.toBeNull()
    expect(plain.handle.el.querySelector('.tk-skin')).toBeNull()
  })

  test('inside an escape hatch, Tinkr\'s skin is used', () => {
    useRing()
    const hatch = document.createElement('div')
    hatch.setAttribute('data-tk-skins', 'off')
    document.body.append(hatch)
    const { kit } = newKit()
    kit.register('tk', true, segmented)
    const handle = kit.create('tk-segmented', { options: ['a'], value: 'a' }, 'me')
    hatch.append(handle.el)
    // Created before it was placed: Tinkr notices on the next frame.
    disposers.push(() => {
      handle.dispose()
      hatch.remove()
    })
    return new Promise<void>((done) =>
      setTimeout(() => {
        const scope = handle.el.firstElementChild!
        expect(scope.getAttribute('data-tk-skin')).toBe('default')
        expect(scope.getAttribute('data-tk-skin-fallback')).toBe('escape-hatch')
        expect(skinRegistry.failures('tk-segmented', 'orrery.ring')).toBe(0)
        done()
      }, 50),
    )
  })
})
