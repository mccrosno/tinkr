import { describe, expect, test } from 'bun:test'
import { roundCorners } from '../src/chat/blocks/flowLayout'
import { adjust, slidersFor } from '../src/chat/blocks/looksMenu'
import { skinRule } from '../src/chat/blocks/skins'
import { skinRegistry } from '../src/kit/skin/registry'
import { color, compileStyles, loads, looksFor, rowMark, settingsOf, takeStyling, underScope } from '../src/chat/blocks/styling'

describe('taking the styling lines out of a card', () => {
  test('skin, style and css lines are removed and the rest is left as written', () => {
    const got = takeStyling('skin: grimoire\nstyle box "Roll": fill accent\nRoll -> Score\ncss:\n  text { letter-spacing: 1px; }\n\n  rect { rx: 2px; }\nScore -> Shop')
    expect(got.source).toBe('Roll -> Score\nScore -> Shop')
    expect(got.rules).toEqual([{ target: 'box', names: ['Roll'], settings: 'fill accent' }])
    expect(got.css).toContain('letter-spacing')
    expect(got.css).toContain('rx: 2px')
  })

  test('a card without them keeps its text exactly', () => {
    const source = 'type: bar\r\nx: a, b\r\nErrors: 1, 2\r\n'
    expect(takeStyling(source).source).toBe(source)
  })

  test('nothing after rows: or query: is taken, since it is data', () => {
    const source = 'rows:\nstyle,css\ncss:\n  a,b'
    expect(takeStyling(source).source).toBe(source)
    expect(takeStyling('from: db:main\nquery: select 1\nskin: paper').skin).toBe('')
  })

  test("a dashboard takes only its own lines, leaving each section's", () => {
    const got = takeStyling('skin: neon\n=== chart A\nskin: paper', true)
    expect(got.source).toBe('=== chart A\nskin: paper')
  })

  test('a line between two boxes is named by both', () => {
    expect(takeStyling('style line "Quota met?" -> "Shop": dashed').rules[0]!.names).toEqual(['Quota met?', 'Shop'])
  })

  test('a skin nothing offers is taken out and leaves the theme', () => {
    expect(takeStyling('skin: grimoire\nA -> B')).toMatchObject({ skin: '', source: 'A -> B' })
  })

  test('mistakes are said, not ignored', () => {
    expect(() => compileStyles([{ target: 'box', names: [], settings: 'wobble' }], 'X')).toThrow('no "wobble" setting')
    expect(() => compileStyles([{ target: 'line', names: [], settings: 'corner 4' }], 'X')).toThrow("doesn't apply")
  })
})

describe('style lines as CSS', () => {
  const css = (line: string) => compileStyles(takeStyling(line).rules, 'X')

  test('a box is filled by its shape, under the card', () => {
    expect(css('style box "Roll": fill accent')).toBe('X [data-node="Roll"] rect, X [data-node="Roll"] polygon, X [data-node="Roll"] ellipse { fill: var(--tk-accent) !important; background-color: var(--tk-accent) !important }')
  })

  test('a name with braces, a backslash or & stays inside its quotes', () => {
    expect(css('style series a\\} b & c: hide')).toBe('X [data-series="a\\\\} b & c"] { display: none !important }')
  })

  test('colors are theme names or plain CSS colors, and nothing else', () => {
    expect(color('ok')).toBe('var(--tk-ok)')
    expect(color('danger soft')).toContain('color-mix')
    expect(color('#1a1008')).toBe('#1a1008')
    expect(() => color('red; } body { display: none')).toThrow()
    expect(() => color('url(http://x)')).toThrow()
  })

  test('text never goes under 11px', () => {
    expect(() => css('style card: size 4')).toThrow('11 to 32')
  })

  test('dashes leave arrow heads alone', () => {
    expect(css('style line: dashed')).toBe('X .tkb-edge:not(.tkb-head) { stroke-dasharray: 6 4 !important }')
  })
})

describe("holding a card's own CSS to the card", () => {
  test('every selector is put under the card', () => {
    expect(underScope('body, .a > b', 'S')).toBe('S body, S .a > b')
    expect(underScope(':scope, :scope:hover text', 'S')).toBe('S, S:hover text')
    expect(underScope('[title="a,b"]', 'S')).toBe('S [title="a,b"]')
  })

  test('one that steps from the card to what is beside it is left out', () => {
    expect(underScope(':scope ~ div', 'S')).toBe('')
    expect(underScope(':scope + div, text', 'S')).toBe('S text')
    expect(underScope(':scope[x="a ~ b"] > i', 'S')).toBe('S[x="a ~ b"] > i')
  })

  test('anything that would load from outside is caught, however it is spelled', () => {
    for (const bad of [
      'background: url("https://example.com/a.png")',
      'background: url(//example.com/a.png)',
      'background: u\\72l("https://example.com/a")',
      'background-image: image-set("https://example.com/a" 1x)',
      '--x: \'url("data:\' url(https://example.com/a) \'")\'',
      'background: url("data:image/png;base64,AA"), url("a.png")',
    ]) expect(loads(bad)).toBe(true)
  })

  test('pictures written into the CSS, and words that only mention url(, are fine', () => {
    for (const good of [
      'background: url("data:image/svg+xml;utf8,<svg xmlns=\\"http://www.w3.org/2000/svg\\"/>")',
      'background: url(data:image/png;base64,AAAA)',
      'content: "see url(x)"',
      'fill: var(--tk-accent); transform: translate(2px)',
    ]) expect(loads(good)).toBe(false)
  })
})

describe('what a card draws itself', () => {
  const rules = (text: string) => takeStyling(text).rules

  test('rows are chosen by a condition, which may hold a colon', () => {
    const [rule] = rules('style rows where start > "12:30": fill danger soft')
    expect(rule!.where).toBe('start > "12:30"')
    expect(compileStyles([rule!], 'X')).toStartWith(`X tr[data-tk-match~="${rowMark('start > "12:30"')}"] td { background:`)
  })

  test("a column's format becomes a data line, and keeps its comma", () => {
    const got = takeStyling('style column quota: format 0,0.00, bar\nrows:\nquota\n1')
    expect(got.source).toBe('format: quota = 0,0.00\nrows:\nquota\n1')
    expect(settingsOf(got.rules[0]!)).toEqual([['format', '0,0.00'], ['bar', '']])
  })

  test('looks are gathered for one piece, later lines winning', () => {
    const all = rules('style box: icon dice\nstyle box "Roll": icon star, shape hexagon\nstyle line "A" -> "B": curved')
    expect(looksFor(all, 'box', 'Roll')).toEqual({ icon: 'star', shape: 'hexagon' })
    expect(looksFor(all, 'box', 'Shop')).toEqual({ icon: 'dice' })
    expect(looksFor(all, 'line', 'A', 'B')).toEqual({ curved: '' })
    expect(looksFor(all, 'line', 'B', 'A')).toEqual({})
  })

  test('an unknown icon or shape is said', () => {
    expect(() => compileStyles(rules('style box: icon dragon'), 'X')).toThrow('no "dragon" icon')
    expect(() => compileStyles(rules('style box: shape blob'), 'X')).toThrow('"shape" takes')
  })

  test('a hidden line label is only the label', () => {
    expect(compileStyles(rules('style line "A" -> "B": label hide'), 'X')).toBe('X .tkb-edge-label[data-from="A"][data-to="B"] { display: none !important }')
  })

  test('corners are rounded, never by more than half a run', () => {
    expect(roundCorners('M0 0V50H40V100', 10)).toBe('M0 0V40Q0 50 10 50H30Q40 50 40 60V100')
    expect(roundCorners('M0 0V8H40', 10)).toBe('M0 0V4Q0 8 4 8H40')
    expect(roundCorners('M0 0V100', 10)).toBe('M0 0V100')
  })
})

describe('the looks menu', () => {
  const styling = { ...takeStyling(['style box "Roll": glow strong red, shape pill', 'style line: thickness thick, animate'].join(String.fromCharCode(10))), skin: 'neon' }

  test('a slider for each amount, starting where the line put it', () => {
    expect(slidersFor(styling.rules).map((s) => [s.label, s.value])).toEqual([
      ['Box Roll: glow', 80],
      ['Line: thickness', 4],
      ['Line: animate speed', 1],
    ])
  })

  test('what the user chose wins, and keeps the rest of the line', () => {
    const got = adjust(styling, { skin: '', amounts: { '0.glow': 10, '1.animate': 0 } }, [])
    expect(got.skin).toBe('')
    expect(got.rules.map((r) => r.settings)).toEqual(['glow 10 red, shape pill', 'thickness thick, animate slow'])
  })

  test('a skin that is gone, or an amount out of range, is ignored', () => {
    const got = adjust(styling, { skin: 'gone', amounts: { '0.glow': 999 } }, ['neon'])
    expect(got.skin).toBe('neon')
    expect(slidersFor(styling.rules, { amounts: { '0.glow': 999 } })[0]!.value).toBe(80)
    expect(got.rules[0]!.settings).toBe('glow 80 red, shape pill')
  })
})

/** What api.skins.register({ target: 'card:*', ... }) puts on the registry: a card skin offered as "<plugin>.<name>". */
const registerSkin = (plugin: string, def: { name: string; colors?: Record<string, string>; font?: string; scheme?: 'dark' | 'light'; css?: string }) => ({
  dispose: skinRegistry.register({ id: `${plugin}.${def.name}`, target: 'card:*', provider: `plugin ${plugin}`, ...def } as never),
})

describe("plugins' skins", () => {
  const skin = { name: 'blood', colors: { surface: '#200', accent: 'crimson' }, scheme: 'dark' as const }

  test('can be asked for while the plugin is on', () => {
    expect(takeStyling('skin: blood').skin).toBe('')
    const added = registerSkin('p', skin)
    expect(takeStyling('skin: blood').skin).toBe('blood')
    added.dispose()
    expect(takeStyling('skin: blood').skin).toBe('')
  })

  test('colors and fonts are checked, so a skin cannot write other rules', () => {
    expect(skinRule(skin)).toBe('[data-tk-skin="blood"] { --tk-surface: #200; --tk-accent: crimson; color-scheme: dark; }')
    expect(() => skinRule({ name: 'x', colors: { surface: 'red; } body { display: none' } })).toThrow("isn't a color")
    expect(() => skinRule({ name: 'x', font: 'a; } body {' })).toThrow('font names')
    expect(() => skinRule({ name: 'x', font: 'a"' })).toThrow('font names')
  })
})
