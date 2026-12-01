// What Claude's `inspect_ui` and `reload_plugin` tools say about the window: that none of
// its text gets out, how elements and stylesheets are described, and the reports built
// from them. Reading the real page (src/ui/inspectPage.ts) needs the app.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import type { PluginModule } from '../src/plugins/api'
import { PluginLoader, type PluginSource } from '../src/plugins/loader'
import { answerPluginTool, reportInspection, reportPlugin } from '../src/plugins/report'
import { usePlugins } from '../src/stores/plugins'
import { usePluginStyles } from '../src/stores/pluginStyles'
import { useSettings } from '../src/stores/settings'
import { newStats, FrameLoop, type FrameClock } from '../src/ui/frame'
import { classesOf, cleanValue, describeParts, describeTree, drawnArea, framesText, stylesOf, targetText, type Measure } from '../src/ui/inspect'
import type { PageView } from '../src/ui/inspectPage'
import { checkSelectors, selectorsIn, splitSelectors, unknownParts, withoutStates } from '../src/ui/selectors'
import { StyleSheets, type StyleDocument, type StyleElement } from '../src/ui/styleSheets'
import { FakeFs } from './fakeFs'

interface Fake {
  tagName: string
  getAttribute(name: string): string | null
  children: Fake[]
  textContent: string
  seen: boolean
  styles: Record<string, string>
}

/** A pretend element. `text` is there to prove it's never reported. */
function el(tag: string, attributes: Record<string, string> = {}, children: Fake[] = [], extra: Partial<Fake> = {}): Fake {
  return {
    tagName: tag.toUpperCase(),
    getAttribute: (name) => attributes[name] ?? null,
    children,
    textContent: 'SECRET text',
    seen: true,
    styles: {},
    ...extra,
  }
}

/** Every attribute and style that was asked for, to check nothing else is. */
let asked: string[] = []
const measure: Measure<Fake> = {
  box: (e) => ({ seen: e.seen ? { x: 10.4, y: 20.6, width: 100, height: 30 } : null, empty: false }),
  style: (e) => (property) => {
    asked.push(property)
    return e.styles[property] ?? ''
  },
}

describe('redaction', () => {
  const secrets = {
    title: 'SECRET C:\\Users\\me\\notes.txt',
    'aria-label': 'SECRET chat name',
    value: 'SECRET typed',
    placeholder: 'SECRET hint',
    href: 'https://SECRET.example',
    src: 'SECRET.png',
    alt: 'SECRET picture',
    id: 'SECRET-id',
    name: 'SECRET-name',
    style: 'background: url(SECRET)',
    'data-testid': 'SECRET-test',
    'data-path': 'SECRET/path',
  }

  test('no text and no other attribute reaches a part or an overview', () => {
    const tree = el('div', { ...secrets, 'data-tk-part': 'chat', class: 'chat' }, [
      el('button', { ...secrets, type: 'button', 'aria-pressed': 'true' }),
      el('input', secrets),
    ])
    const text = [...describeTree([tree], measure), ...describeParts(['chat'], () => [tree], measure)].join('\n')
    expect(text).not.toContain('SECRET')
    expect(text).toContain('div data-tk-part="chat" .chat  [10,21 100×30]')
    expect(text).toContain('button type="button" aria-pressed="true"')
  })

  test('only listed styles are read, and addresses in them are removed', () => {
    asked = []
    const styled = el('div', {}, [], {
      styles: { 'background-image': 'url("file:///C:/SECRET/a.png"), linear-gradient(red, blue)', content: '"SECRET"', cursor: "url('SECRET.cur'), pointer" },
    })
    const text = describeTree([styled], measure).join('\n')
    expect(text).not.toContain('SECRET')
    expect(text).toContain('background-image: url(…), linear-gradient(red, blue)')
    expect(asked).not.toContain('content')
    expect(cleanValue('url( data:image/png;base64,SECRET )')).toBe('url(…)')
    expect(cleanValue('url("a)SECRET")')).toBe('url(…)')
  })

  test("class names that could carry a reply's words are cut", () => {
    const names = classesOf({ getAttribute: () => 'language-SECRET hljs a/b.txt "q" ok_1 ͼ2 ' + 'x'.repeat(60) })
    expect(names).toEqual(['language-…', 'hljs', 'ok_1', 'ͼ2'])
  })
})

describe('describing elements', () => {
  test('plain styles are left out, four equal borders are one, and children repeat only differences', () => {
    const base: Record<string, string> = { display: 'block', position: 'static', color: 'rgb(1, 1, 1)', 'border-top': '0px none rgb(0, 0, 0)', opacity: '1' }
    const parent = (p: string) => base[p] ?? ''
    expect(stylesOf(parent)).toBe('color: rgb(1, 1, 1)')
    const border = '1px solid rgb(9, 9, 9)'
    const boxed: Record<string, string> = { ...base, 'border-top': border, 'border-right': border, 'border-bottom': border, 'border-left': border, display: 'flex', 'flex-direction': 'column' }
    expect(stylesOf((p) => boxed[p] ?? '', parent)).toBe(`display: flex; flex-direction: column; border: ${border}`)
    expect(stylesOf((p) => ({ ...boxed, 'border-left': '' })[p] ?? '', parent)).toContain(`border-top: ${border}`)
  })

  test('what is only inherited from around the elements is left out', () => {
    const around = (p: string) => (p === 'color' ? 'rgb(1, 1, 1)' : '')
    const child = el('div', {}, [], { styles: { color: 'rgb(1, 1, 1)' } })
    expect(describeTree([child], measure, { parent: around })).toHaveLength(1)
    expect(describeTree([child], measure)[1]).toContain('color: rgb(1, 1, 1)')
  })

  test('siblings that look alike are described twice and then counted, those on screen first', () => {
    const message = (key: string, seen: boolean) => el('div', { 'data-tk-part': 'chat.message', 'data-tk-key': key }, [], { seen })
    const list = el('div', {}, [message('1', false), message('2', false), message('3', true), message('4', true), el('p')])
    const lines = describeTree([list], measure)
    const text = lines.join('\n')
    expect(text).toContain('data-tk-key="3"')
    expect(text).toContain('data-tk-key="4"')
    expect(text).not.toContain('data-tk-key="1"')
    expect(text).toContain('… 2 more like these (0 on screen)')
    expect(text).toContain('  p  [')
  })

  test('nothing inside something out of view or display: none, nor inside a drawing', () => {
    const inside = el('span', { class: 'inside' })
    const hidden = el('div', {}, [inside], { seen: false, styles: { display: 'none' } })
    const away = el('section', {}, [inside], { seen: false })
    const drawing = el('svg', {}, [el('path', { class: 'inside' })])
    const text = describeTree([hidden, away, drawing], measure).join('\n')
    expect(text).toContain('div  [display: none]')
    expect(text).toContain('section  [not on screen]')
    expect(text).not.toContain('inside')
  })

  test('positions can be given from an origin, and there is a limit', () => {
    const many = Array.from({ length: 5 }, (_, i) => el('div', { class: `c${i}` }))
    const lines = describeTree(many, measure, { origin: { x: 10, y: 20 }, budget: 3 })
    expect(lines.filter((l) => l.startsWith('div'))).toHaveLength(3)
    expect(lines[0]).toContain('[0,1 100×30]')
    expect(lines.at(-1)).toContain('cut off')
  })

  test('the overview lists parts on screen and names the others', () => {
    const tabs = Array.from({ length: 6 }, (_, i) => el('div', { 'data-tk-part': 'tab', 'data-tk-panel': `p${i}` }))
    const text = describeParts(['tab', 'toast'], (part) => (part === 'tab' ? tabs : []), measure).join('\n')
    expect(text).toContain('- tab (6)\n    10,21 100×30 data-tk-panel="p0"')
    expect(text).toContain('… 2 more')
    expect(text).toContain('Not on screen now: toast')
  })

  test('what a canvas has drawn', () => {
    const data = new Uint8ClampedArray(4 * 3 * 4)
    expect(drawnArea(data, 4, 3)).toBeNull()
    data[(1 * 4 + 1) * 4 + 3] = 255
    data[(2 * 4 + 3) * 4 + 3] = 1
    expect(drawnArea(data, 4, 3)).toEqual({ x: 1, y: 1, width: 3, height: 2 })
  })

  test('targets are named as the plugin gave them', () => {
    expect(targetText(undefined)).toBe('the whole window')
    expect(targetText('chat')).toBe('chat')
    expect(targetText({ part: 'chat.message', role: 'user' })).toBe('chat.message, role user')
    expect(targetText({ part: 'tab', panel: 'files' })).toBe('tab in panel "files"')
    expect(targetText({ part: 'panel', panel: 'files' })).toBe('panel "files"')
    expect(targetText({ getBoundingClientRect() {} } as unknown as HTMLElement)).toBe('an element it chose')
  })
})

describe('frame timing', () => {
  test('the loop counts frames, time and failures', () => {
    let now = 0
    let next: ((time: number) => void) | null = null
    const clock: FrameClock = { request: (f) => ((next = f), 1), cancel: () => {}, now: () => now }
    const loop = new FrameLoop(clock)
    const stats = newStats()
    let broken = false
    loop.add({
      stats,
      active: () => true,
      run: () => {
        if (broken) throw new Error('no floor')
        now += 2
      },
      failed: () => {},
      slow: () => {},
    })
    const frame = () => next!(now)
    frame()
    frame()
    expect(framesText(stats)).toBe('onFrame: ran 2 frames, 2.0 ms on average, worst 2.0 ms')
    broken = true
    for (let i = 0; i < 5; i++) frame()
    expect(stats).toMatchObject({ frames: 7, failures: 5, stopped: true, lastError: 'no floor' })
    expect(framesText(stats)).toContain('failed 5 times, last with "no floor" (stopped: it kept failing)')
    expect(framesText(newStats())).toContain("hasn't run yet")
    expect(framesText({ ...newStats(), frames: 1, failures: 1, lastError: 'x' })).toBe('onFrame: ran 1 frame; failed 1 time, last with "x"')
  })
})

describe('checking stylesheets', () => {
  test('selector lists split at the top level only', () => {
    expect(splitSelectors('a, b:is(c, d) e, [title="x,y"]')).toEqual(['a', 'b:is(c, d) e', '[title="x,y"]'])
  })

  test('what is only sometimes true is taken out before looking', () => {
    const part = '[data-tk-part~="chat.send"]'
    expect(withoutStates(`${part}:hover:not(:disabled)`)).toBe(part)
    expect(withoutStates(`${part}::after`)).toBe(part)
    expect(withoutStates('.a > ::before')).toBe('.a > *')
    expect(withoutStates('.a :focus-visible .b')).toBe('.a * .b')
    expect(withoutStates(`html[data-tk-activity="thinking"] ${part}[data-tk-state~="busy"]`)).toBe(`html ${part}`)
    // A colon inside a value or escaped in a name isn't a pseudo-class.
    expect(withoutStates('[data-tk-panel="a:b"] .x\\:y')).toBe('[data-tk-panel="a:b"] .x\\:y')
    // Nothing left to look for.
    for (const s of [':root', '*', '::-webkit-scrollbar', ':is(.a, .b) > *']) expect(withoutStates(s)).toBeNull()
  })

  test('part names Tinkr does not have', () => {
    expect(unknownParts('[data-tk-part~="chat.sendbutton"] [data-tk-part="chat"]')).toEqual(['chat.sendbutton'])
    expect(unknownParts("div:not([data-tk-part~='nope'])")).toEqual(['nope'])
    // A partial match isn't a name.
    expect(unknownParts('[data-tk-part^="chat"]')).toEqual([])
  })

  test('selectors inside @media, keyframes and nested rules', () => {
    const rules = [
      { selectorText: '.a, .b', cssRules: [{ selectorText: '& .c' }, { selectorText: '.d &' }] },
      { cssRules: [{ selectorText: '.in-media' }] },
      { cssRules: [{}] }, // @keyframes: its steps have no selector
    ]
    expect(selectorsIn(rules)).toEqual(['.a', '.b', '.a .c', '.b .c', '.d .a', '.d .b', '.in-media'])
  })

  test('unknown names and selectors that match nothing, each once', () => {
    const present = new Set(['.here'])
    const result = checkSelectors(
      ['.here:hover', '.gone', '.gone', '[data-tk-part~="nope"]', '::selection', '!!'],
      (s) => {
        if (s === '!!') throw new Error('not a selector')
        return present.has(s)
      },
    )
    expect(result).toEqual({ unknown: ['nope'], unmatched: ['.gone'] })
  })

  test("a plugin's own stylesheets and overrides are found", () => {
    const made: StyleElement[] = []
    const doc: StyleDocument<StyleElement> = {
      createElement: () => ({ textContent: '', setAttribute() {}, remove() {} }),
      head: { append: (e) => made.push(e), insertBefore: (e) => made.unshift(e) },
    }
    const sheets = new StyleSheets<StyleElement>(() => doc, () => {})
    sheets.add('b', 'b {}')
    sheets.add('a', 'a {}')
    expect(sheets.of('a').map((s) => s.textContent)).toEqual(['a {}'])
    setActivePinia(createPinia())
    const styles = usePluginStyles()
    styles.addOverride('a', { accent: 'red' })
    styles.addOverride('b', { text: 'blue' })
    expect(styles.tokensOf('a')).toEqual({ '--tk-accent': 'red' })
  })
})

describe('the reports', () => {
  const DIR = '/home/me/.config/tinkr/plugins'
  let loader: PluginLoader
  let problem: boolean
  let looked: string[]
  const page: PageView = {
    plugin(name, detail) {
      looked.push(`${name} ${detail}`)
      return { lines: ['Overlays: 1'], problem }
    },
    window({ part }) {
      if (part === 'nope') throw new Error('there\'s no part called "nope"')
      return [part ? `Inside ${part}` : 'Window overview']
    },
  }

  beforeEach(async () => {
    setActivePinia(createPinia())
    usePlugins().dir = DIR
    await useSettings().load(new FakeFs({ '/home/me/.config/tinkr': null }), '/home/me/.config/tinkr/settings.json')
    const module: PluginModule = { activate: () => {} }
    const source: PluginSource = {
      dir: DIR,
      list: async () => ['pet'],
      manifest: async (name) => ({ name }),
      importModule: async () => module,
      readFile: async () => '',
      fileUrl: () => '',
      watch: async () => () => {},
    }
    loader = new PluginLoader(source, async () => true)
    await loader.loadFromDisk()
    await loader.askPending()
    problem = false
    looked = []
  })

  test('reload and status say what the plugin has on screen, and problems there are errors', async () => {
    const fine = await reportPlugin(loader, 'reload', 'pet', 0, page)
    expect(fine).toMatchObject({ isError: false })
    expect(fine.text).toContain('Overlays: 1')
    expect(looked).toEqual(['pet false'])
    problem = true
    const bad = await reportPlugin(loader, 'status', 'pet', 0, page)
    expect(bad.isError).toBe(true)
    expect(bad.text).toContain('on, but there are problems below')
  })

  test('a plugin that is off has nothing on screen to report', async () => {
    await loader.setEnabled('pet', false)
    const report = await reportPlugin(loader, 'status', 'pet', 0, page)
    expect(report.text).not.toContain('Overlays')
    expect(looked).toEqual([])
  })

  test('inspect: an overview, a part, a plugin, or a plugin and a part', async () => {
    expect(reportInspection({}, page)).toEqual({ text: 'Window overview', isError: false })
    expect(reportInspection({ part: 'chat' }, page).text).toBe('Inside chat')
    const plugin = reportInspection({ name: 'pet' }, page)
    expect(plugin.text).toBe('Plugin "pet": on\nOverlays: 1')
    expect(looked).toEqual(['pet true'])
    expect(reportInspection({ name: 'pet', part: 'chat' }, page).text).toContain('Overlays: 1\n\nInside chat')
  })

  test('inspect says what was wrong with the question', () => {
    expect(reportInspection({ part: 'nope' }, page)).toEqual({ text: 'there\'s no part called "nope"', isError: true })
    expect(reportInspection({ name: 'ghost' }, page).text).toContain('hasn\'t loaded a plugin named "ghost"')
    expect(reportInspection({ name: '../x' }, page).text).toContain("can't be a plugin folder name")
  })

  test('each tool goes to its report, and inspect needs no plugins folder', async () => {
    usePlugins().dir = null
    expect(await answerPluginTool(null, { action: 'inspect' }, page)).toEqual({ text: 'Window overview', isError: false })
    expect((await answerPluginTool(null, { action: 'status', name: 'pet' }, page)).isError).toBe(true)
  })

  test('a very long answer is cut', () => {
    const long: PageView = { ...page, window: () => ['x'.repeat(40_000)] }
    expect(reportInspection({}, long).text.length).toBeLessThan(17_000)
  })
})
