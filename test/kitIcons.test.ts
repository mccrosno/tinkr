import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { chip } from '../src/kit/components/chip'
import { section } from '../src/kit/components/section'
import { segmented } from '../src/kit/components/segmented'
import { tabs } from '../src/kit/components/tabs'
import { iconNames, iconPath, onIconsChange, registerIcons, resetIcons } from '../src/kit/icons'
import { UI_ICONS } from '../src/builtins/icons'
import { installDom } from './dom'
import { newKit } from './kitHarness'

let dom: ReturnType<typeof installDom>
beforeAll(() => void (dom = installDom()))
afterAll(() => dom.uninstall())
afterEach(() => resetIcons())

const BOX = 'M4 4h16v16H4z'
const DOT = 'M12 12h.01'

describe('named icons', () => {
  test('a name is Tinkr\'s own, path data stands for itself, anything else is nothing', () => {
    expect(iconPath('rewind')).toBe(UI_ICONS.rewind)
    expect(iconPath('chevronLeft')).toBe(UI_ICONS.chevronLeft)
    expect(iconPath(BOX)).toBe(BOX)
    expect(iconPath('no-such-icon')).toBeUndefined()
    expect(iconPath('http://x/y.svg')).toBeUndefined()
    expect(iconPath(3)).toBeUndefined()
  })
  test('a registered set redraws a name, the newest wins, and removing it restores the rest', () => {
    const warnings: string[] = []
    const first = registerIcons('a', { rewind: BOX, mine: DOT, 'bad name': BOX, worse: 'https://x/y.svg' }, (m) => warnings.push(m))
    expect(warnings).toHaveLength(2)
    expect(iconPath('rewind')).toBe(BOX)
    expect(iconPath('mine')).toBe(DOT)
    expect(iconNames()).toContain('mine')
    const second = registerIcons('b', { rewind: DOT })
    expect(iconPath('rewind')).toBe(DOT)
    second()
    expect(iconPath('rewind')).toBe(BOX)
    first()
    expect(iconPath('rewind')).toBe(UI_ICONS.rewind)
    expect(iconPath('mine')).toBeUndefined()
  })
  test('listeners hear about every change', () => {
    let heard = 0
    const stop = onIconsChange(() => heard++)
    const remove = registerIcons('a', { x: BOX })
    remove()
    stop()
    registerIcons('b', { y: BOX })
    expect(heard).toBe(2)
  })
})

describe('icons in components', () => {
  test('a tab drawn by name is drawn again when the name is redrawn', () => {
    const { kit } = newKit()
    kit.register('tk', true, tabs)
    const h = kit.create('tk-tabs', { tabs: [{ id: 'a', icon: 'mine', title: 'A' }], value: 'a' }, 'me')
    expect(h.el.querySelector('svg')).toBeNull()
    registerIcons('p', { mine: BOX })
    expect(h.el.querySelector('svg path')!.getAttribute('d')).toBe(BOX)
    h.dispose()
  })
  test('iconActive shows while selected; tone and iconPosition are attributes', () => {
    const { kit } = newKit()
    kit.register('tk', true, tabs)
    kit.register('tk', true, segmented)
    const t = kit.create('tk-tabs', { tabs: [{ id: 'a', icon: BOX, iconActive: DOT, tone: 'warn', title: 'A' }, { id: 'b', icon: BOX, title: 'B' }], value: 'a', iconPosition: 'end' }, 'me')
    const [a] = [...t.el.querySelectorAll('button')]
    expect(a!.querySelector('svg path')!.getAttribute('d')).toBe(DOT)
    expect(a!.getAttribute('data-tone')).toBe('warn')
    expect((t.el.querySelector('[role=tablist]') ?? t.el).getAttribute('data-icon-position')).toBe('end')
    const s = kit.create('tk-segmented', { options: [{ value: 'a', icon: BOX, iconActive: DOT, tone: 'ok', title: 'A' }, { value: 'b', icon: BOX, title: 'B' }], value: 'a' }, 'me')
    const [sa, sb] = [...s.el.querySelectorAll('button')]
    expect(sa!.querySelector('svg path')!.getAttribute('d')).toBe(DOT)
    expect(sa!.getAttribute('data-tone')).toBe('ok')
    sb!.click()
    expect(sa!.querySelector('svg path')!.getAttribute('d')).toBe(BOX)
    expect(sb!.querySelector('svg path')!.getAttribute('d')).toBe(BOX)
    t.dispose()
    s.dispose()
  })
  test('an unknown tone is dropped', () => {
    const { kit } = newKit()
    kit.register('tk', true, segmented)
    const s = kit.create('tk-segmented', { options: [{ value: 'a', icon: BOX, tone: 'pink', title: 'A' }], value: 'a' }, 'me')
    expect(s.el.querySelector('button')!.hasAttribute('data-tone')).toBe(false)
    s.dispose()
  })
  test('a chip and a section draw an icon, change it and take it away', () => {
    const { kit } = newKit()
    kit.register('tk', true, chip)
    kit.register('tk', true, section)
    const c = kit.create('tk-chip', { label: 'Hi', icon: BOX }, 'me')
    expect(c.el.querySelector('svg.tk-chip-icon path')!.getAttribute('d')).toBe(BOX)
    expect(c.el.querySelector('.tk-chip-icon')!.nextElementSibling!.className).toContain('tk-chip-label')
    c.update({ label: 'Hi', icon: DOT })
    expect(c.el.querySelector('svg.tk-chip-icon path')!.getAttribute('d')).toBe(DOT)
    c.update({ label: 'Hi', clickable: true, icon: DOT })
    expect(c.el.querySelectorAll('svg.tk-chip-icon')).toHaveLength(1)
    expect(c.el.querySelector('button.tk-chip-body svg.tk-chip-icon')).not.toBeNull()
    c.update({ label: 'Hi', icon: '' })
    expect(c.el.querySelector('svg.tk-chip-icon')).toBeNull()
    const s = kit.create('tk-section', { title: 'T', icon: BOX }, 'me')
    expect(s.el.querySelector('.tk-section-heading svg.tk-section-icon')).not.toBeNull()
    s.update({ title: 'T', icon: BOX, collapsible: true })
    expect(s.el.querySelectorAll('svg.tk-section-icon')).toHaveLength(1)
    expect(s.el.querySelector('button.tk-section-toggle svg.tk-section-icon')).not.toBeNull()
    c.dispose()
    s.dispose()
  })
})

describe('the window\'s own icons', () => {
  test('redrawn follows a registered name, and leaves other paths alone', async () => {
    const { redrawn } = await import('../src/kit/icons')
    expect(redrawn(UI_ICONS.rewind)).toBe(UI_ICONS.rewind)
    const remove = registerIcons('p', { rewind: BOX })
    expect(redrawn(UI_ICONS.rewind)).toBe(BOX)
    expect(redrawn(DOT)).toBe(DOT)
    remove()
    expect(redrawn(UI_ICONS.rewind)).toBe(UI_ICONS.rewind)
  })
})
