// How see-through things are, the colors that follow, and the native effect behind the
// window.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { paintPanels } from '../src/layout/panelColors'
import { useAppearance } from '../src/stores/appearance'
import { usePlugins } from '../src/stores/plugins'
import { useSettings } from '../src/stores/settings'
import { SYSTEM_THEME, themeVars, type ResolvedTheme } from '../src/theme/apply'
import { backdropSetter, supportedBackdrops } from '../src/theme/backdrop'
import { pictureOpacity, readChoices, resolveTransparency, type Backdrop, type TransparencyChoices } from '../src/theme/transparency'
import { FakeFs } from './fakeFs'

const WINDOWS: Backdrop[] = ['clear', 'blur', 'acrylic', 'mica']
const theme = (over: Partial<ResolvedTheme> = {}): ResolvedTheme => ({ ...SYSTEM_THEME, id: 't', name: 'T', kind: 'dark', ...over })
const picture = { url: 'x.svg', size: 'cover' as const, position: 'center', opacity: 1 }
const none: TransparencyChoices = { panel: {} }
const base = (name: string) => ({ '--tk-bg': '#111111', '--tk-window': '#000000' })[name] ?? '#222222'

describe('how see-through things are', () => {
  test('nothing is see-through with nothing behind', () => {
    const t = resolveTransparency(theme({ translucency: 0.5 }), { panels: 0.4, panel: { chat: 0.2 } }, WINDOWS)
    expect(t).toEqual({ backdrop: null, panels: 0, frame: 0, panel: {} })
  })

  test('turning see-through on for a solid theme shows something', () => {
    const t = resolveTransparency(theme(), { backdrop: 'acrylic', panel: {} }, WINDOWS)
    expect(t).toEqual({ backdrop: 'acrylic', panels: 0.5, frame: 0.5, panel: {} })
  })

  test('a theme’s backdrop and amounts are used, and the user can turn it off', () => {
    const glass = theme({ backdrop: 'acrylic', translucency: 0.4, windowTranslucency: 0.6, panelTranslucency: { editor: 0.1 } })
    expect(resolveTransparency(glass, none, WINDOWS)).toEqual({ backdrop: 'acrylic', panels: 0.4, frame: 0.6, panel: { editor: 0.1 } })
    expect(resolveTransparency(glass, { backdrop: 'off', panel: {} }, WINDOWS).backdrop).toBeNull()
    // A theme that wants solid panels over a see-through window gets them.
    expect(resolveTransparency(theme({ backdrop: 'clear' }), none, WINDOWS).panels).toBe(0)
  })

  test('the user’s single panels beat their "all panels", which beats the theme’s single ones', () => {
    const glass = theme({ backdrop: 'clear', translucency: 0.4, panelTranslucency: { editor: 0.1, terminal: 0.7 } })
    expect(resolveTransparency(glass, { panel: { editor: 0.2 } }, WINDOWS).panel).toEqual({ editor: 0.2, terminal: 0.7 })
    const all = resolveTransparency(glass, { panels: 0.5, panel: { editor: 0.2 } }, WINDOWS)
    expect([all.panels, all.panel]).toEqual([0.5, { editor: 0.2 }])
  })

  test('turning the panels up leaves the window’s color as it was', () => {
    const dusk = theme({ background: picture, translucency: 0.5 })
    const t = resolveTransparency(dusk, { backdrop: 'blur', panels: 0.9, panel: {} }, WINDOWS)
    expect([t.panels, t.frame, pictureOpacity({ ...dusk, background: picture }, t)]).toEqual([0.9, 0.5, 0.5])
  })

  test('where an effect isn’t available it’s clear, or nothing', () => {
    const glass = theme({ backdrop: 'acrylic', translucency: 0.4 })
    expect(resolveTransparency(glass, none, supportedBackdrops('X11; Linux x86_64')).backdrop).toBe('clear')
    expect(resolveTransparency(glass, none, supportedBackdrops('Macintosh; Intel Mac OS X')).backdrop).toBeNull()
    const windows = supportedBackdrops('Windows NT 10.0')
    expect(windows).toEqual(['blur', 'acrylic', 'mica'])
    // No clear see-through there: a theme or a saved choice asking for it gets blur.
    expect(resolveTransparency(theme({ backdrop: 'clear' }), none, windows).backdrop).toBe('blur')
    expect(resolveTransparency(theme(), { backdrop: 'clear', panel: {} }, windows).backdrop).toBe('blur')
  })

  test('saved choices are checked and kept in range', () => {
    expect(readChoices({ backdrop: 'frosted', panels: 'half', frame: 7, panel: { chat: -1, files: 'x', editor: 0.5 } })).toEqual({
      backdrop: undefined,
      panels: undefined,
      frame: 0.9,
      panel: { chat: 0, editor: 0.5 },
    })
  })
})

describe('the colors', () => {
  test('over the desktop the window’s color washes over it, and panels differ where asked', () => {
    const see = { backdrop: 'clear' as const, panels: 0.4, frame: 0.2, panel: { editor: 0, chat: 0.4, terminal: 0.8 } }
    const r = themeVars(theme(), base, false, see)
    expect(r.vars['--tk-window']).toBe('color-mix(in srgb, #000000 80%, transparent)')
    expect(r.vars['--tk-bg']).toBe('color-mix(in srgb, #111111 60%, transparent)')
    // "chat" is the same as the rest, so it needs nothing of its own.
    expect(Object.keys(r.panels)).toEqual(['editor', 'terminal'])
    expect(r.panels.editor!['--tk-bg']).toBe('#111111')
    expect(r.panels.terminal!['--tk-bg']).toBe('color-mix(in srgb, #111111 20%, transparent)')
    expect(r.seeThrough).toBe(true)
    expect(r.blur).toBe(0) // the system blurs the desktop, not the page
  })

  test('over the desktop a theme’s picture becomes a wash of it, unless the theme asks for both', () => {
    const dusk = { ...theme({ translucency: 0.5, blur: 18 }), background: picture }
    const chosen = resolveTransparency(dusk, { backdrop: 'acrylic', frame: 0.6, panel: {} }, WINDOWS)
    expect(pictureOpacity(dusk, chosen)).toBeCloseTo(0.4)
    // The picture is the wash, so the window adds no color of its own.
    expect(themeVars(dusk, base, false, chosen).vars['--tk-window']).toBe('transparent')
    expect(pictureOpacity(dusk, resolveTransparency(dusk, none, WINDOWS))).toBe(1)
    const both = { ...theme({ backdrop: 'clear' }), background: { ...picture, opacity: 0.7 } }
    expect(pictureOpacity(both, resolveTransparency(both, none, WINDOWS))).toBe(0.7)
  })

  test('one see-through panel over a picture gets the picture’s blur', () => {
    const r = themeVars(theme({ background: picture, blur: 10 }), base, false, { backdrop: null, panels: 0, frame: 0, panel: { chat: 0.5 } })
    expect([r.blur, r.seeThrough]).toEqual([10, true])
    expect(r.vars['--tk-bg']).toBeUndefined()
    expect(r.panels.chat!['--tk-bg']).toContain('50%')
  })

  test('panel colors are put on a panel and the card it fronts, and taken off again', () => {
    const element = () => {
      const set = new Map<string, string>()
      return { set, style: { setProperty: (k: string, v: string) => set.set(k, v), removeProperty: (k: string) => set.delete(k) } } as unknown as HTMLElement & { set: Map<string, string> }
    }
    const [panel, card] = [element(), element()]
    paintPanels({ chat: { '--tk-bg': 'red' } }, [{ id: 'chat', el: panel }], [{ front: 'chat', el: card }])
    expect([panel.set.get('--tk-bg'), card.set.get('--tk-bg')]).toEqual(['red', 'red'])
    paintPanels({ chat: { '--tk-bg': 'red' } }, [{ id: 'chat', el: panel }], [{ front: 'files', el: card }])
    expect([panel.set.size, card.set.size]).toEqual([1, 0])
    paintPanels({}, [{ id: 'chat', el: panel }], [])
    expect(panel.set.size).toBe(0)
  })
})

describe('the effect behind the window', () => {
  const fake = () => {
    const calls: string[] = []
    return {
      calls,
      window: {
        clearEffects: async () => void calls.push('clear'),
        setTheme: async (t: string | null) => void calls.push(`theme ${t}`),
        setEffects: async (e: { effects: string[] }) => void calls.push(e.effects.join()),
      },
    }
  }

  test('each change replaces the last, once, starting with whatever a reload left', async () => {
    const { calls, window } = fake()
    const set = backdropSetter(() => {}, () => window)
    await set(null, 'dark')
    await set(null, 'light')
    expect(calls).toEqual(['clear', 'theme null'])
    calls.length = 0
    await set('acrylic', 'dark')
    await set('acrylic', 'dark')
    expect(calls).toEqual(['clear', 'theme dark', 'acrylic'])
    calls.length = 0
    await set('clear', null)
    await set(null, null)
    expect(calls).toEqual(['clear', 'theme null', 'clear', 'theme null'])
  })

  test('a refusal is reported', async () => {
    const problems: string[] = []
    const set = backdropSetter((m) => problems.push(m), () => ({ ...fake().window, clearEffects: async () => Promise.reject(new Error('not allowed')) }))
    await set('mica', 'dark')
    expect(problems[0]).toContain('not allowed')
  })
})

describe('the user’s choices', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    await useSettings().load(new FakeFs({ '/cfg': null }), '/cfg/settings.json')
  })

  test('are stored, and removed when they go back to the theme’s', () => {
    const a = useAppearance()
    usePlugins().registerTheme('themes', 'g', { id: 'g', name: 'G', kind: 'dark', backdrop: 'clear', translucency: 0.4, panelTranslucency: { chat: 2 } }, (p) => p)
    a.select('g')
    expect(a.theme.panelTranslucency).toEqual({ chat: 0.9 })
    a.setPanels(0.6)
    a.setPanel('editor', 0.1)
    expect([a.transparency.panels, a.transparency.panel]).toEqual([0.6, { editor: 0.1 }])
    a.setBackdrop('off')
    expect(a.transparency.backdrop).toBeNull()
    a.setBackdrop(undefined)
    a.setPanels(undefined)
    a.setPanel('editor', undefined)
    const app = useSettings().data.app ?? {}
    expect(Object.keys(app)).toEqual(['appearance.theme'])
  })
})
