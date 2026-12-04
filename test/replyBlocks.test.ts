import { describe, expect, test } from 'bun:test'
import { compileFormula, formatNumber, withUnit } from '../src/chat/blocks/formula'
import { ticks } from '../src/chat/blocks/chart'
import { parseCalc, parseChart, parseChecklist, parseFlow, parseMedia, parseStats, parseSteps } from '../src/chat/blocks/parse'
import { pictureSource } from '../src/chat/blocks/picture'
import { blockFor, blockNotes, registerBlock } from '../src/chat/blocks/registry'
import { splitReply } from '../src/chat/blocks/split'
import { blockState } from '../src/chat/blocks/state'
import { replyMarkdown } from '../src/chat/markdown'
import { compareCells } from '../src/chat/tables'

const isBlock = (name: string) => name === 'chart'
const split = (text: string) => splitReply(replyMarkdown, text, isBlock)

describe('splitting a reply', () => {
  test('a named fence becomes a block, with its title; the rest stays Markdown', () => {
    const parts = split('Before\n\n```chart Errors by week\nx: a\ny: 1\n```\n\nAfter')
    expect(parts.map((p) => p.kind)).toEqual(['html', 'block', 'html'])
    expect(parts[1]).toEqual({ kind: 'block', name: 'chart', title: 'Errors by week', source: 'x: a\ny: 1', closed: true })
  })

  test('other languages, and fences inside lists, stay code', () => {
    expect(split('```ts\nlet a\n```').map((p) => p.kind)).toEqual(['html'])
    expect(split('- item\n\n  ```chart\n  x: a\n  ```').map((p) => p.kind)).toEqual(['html'])
  })

  test('a block still being written is not closed', () => {
    for (const text of ['```chart', '```chart\nx: a', '```chart\nx: a\n``', '````chart\nx: a\n```']) {
      expect(split(text)[0]).toMatchObject({ kind: 'block', closed: false })
    }
  })

  test('links defined at the end of a reply still work before a block', () => {
    const [first] = split('[docs][d]\n\n```chart\n```\n\n[d]: https://example.com')
    expect(first).toMatchObject({ kind: 'html' })
    expect((first as { html: string }).html).toContain('href="https://example.com"')
  })
})

describe('math', () => {
  const html = (text: string) => replyMarkdown.render(text)
  test('is typeset in its three forms', () => {
    for (const text of ['$$x^2$$', '\\[\nx^2\n\\]', 'so \\(x^2\\) holds']) expect(html(text)).toContain('class="katex')
  })
  test('single dollars and code are left alone', () => {
    expect(html('It costs $5, or $6 with $HOME')).not.toContain('katex')
    expect(html('`$$x$$`')).not.toContain('katex')
  })
})

describe('reply HTML', () => {
  test('raw HTML is escaped and table headings can be focused', () => {
    expect(replyMarkdown.render('<img src=x onerror=alert(1)>')).not.toContain('<img')
    expect(replyMarkdown.render('|a|\n|-|\n|1|')).toContain('<th tabindex="0">')
  })
  test('sorting compares numbers by value', () => {
    expect(['12 days', '2 days', '5 days'].sort(compareCells)).toEqual(['2 days', '5 days', '12 days'])
    expect(['$1,200', '$90'].sort(compareCells)).toEqual(['$90', '$1,200'])
  })
})

describe('block formats', () => {
  test('stats', () => {
    expect(parseStats('Done | 76% | 120 | +8')).toEqual([{ label: 'Done', value: '76%', meter: 100, note: '+8' }])
    expect(parseStats('Open | 7')).toEqual([{ label: 'Open', value: '7' }])
    expect(() => parseStats('alone')).toThrow()
  })

  test('chart', () => {
    expect(parseChart('type: bar\nx: a, b\nPhase 2: errors: 1, -2.5')).toEqual({ type: 'bar', labels: ['a', 'b'], series: [{ name: 'Phase 2: errors', values: [1, -2.5] }] })
    expect(() => parseChart('x: a, b\ny: 1')).toThrow('1 values for 2 labels')
    expect(() => parseChart('x: a\ny: lots')).toThrow('number')
    expect(() => parseChart('type: donut\nx: a\ny: -1')).toThrow()
    expect(() => parseChart(`x: a\n${Array.from({ length: 9 }, (_, i) => `s${i}: 1`).join('\n')}`)).toThrow('at most 8')
  })

  test('ticks cover the data in round steps', () => {
    expect(ticks(0, 51)).toEqual([0, 20, 40, 60])
    expect(ticks(-3, 3)).toEqual([-4, -2, 0, 2, 4])
    expect(ticks(0, 0)).toEqual([0, 0.25])
  })

  test('flow rows, including a loop back', () => {
    expect(parseFlow('A -> B -> C\nA -> D').rows).toEqual([['A'], ['B', 'D'], ['C']])
    expect(parseFlow('A -> B\nB -> C\nC -> A').rows).toEqual([['A'], ['B'], ['C']])
    // The longest way down decides the row.
    expect(parseFlow('A -> C\nA -> B\nB -> C').rows).toEqual([['A'], ['B'], ['C']])
    expect(() => parseFlow('A ->')).toThrow()
  })

  test('checklist, steps and media', () => {
    expect(parseChecklist('- [x] one\n[ ] two')).toEqual([{ done: true, text: 'one' }, { done: false, text: 'two' }])
    expect(() => parseChecklist('three')).toThrow()
    expect(parseSteps('Build | Weeks 3-5 | Write it.\nShip | Deploy.')).toEqual([
      { name: 'Build', when: 'Weeks 3-5', text: 'Write it.' },
      { name: 'Ship', when: '', text: 'Deploy.' },
    ])
    expect(parseMedia('![Dice](art/dice (1).png)\n### Dice\nText\n---\nNo picture')).toEqual([
      { picture: 'art/dice (1).png', alt: 'Dice', text: '### Dice\nText' },
      { picture: null, alt: '', text: 'No picture' },
    ])
  })

  test('calc', () => {
    const calc = parseCalc('slider p "Chance (%)" 1 100 17\nslider n "Tries" 1 30 4\nout "Hit" = 100 * (1 - (1 - p/100)^n) "%"')
    expect(calc.sliders[0]).toEqual({ id: 'p', label: 'Chance (%)', min: 1, max: 100, start: 17, step: 1 })
    expect(calc.outputs[0]).toMatchObject({ label: 'Hit', unit: '%' })
    const work = compileFormula(calc.outputs[0]!.formula, ['p', 'n'])
    expect(work({ p: 17, n: 4 })).toBeCloseTo(52.54, 2)
    expect(() => parseCalc('slider p "x" 5 1 2\nout "y" = p')).toThrow()
  })
})

describe('formulas', () => {
  test('a currency sign goes in front of the number', () => {
    expect([withUnit(72, '$'), withUnit(-5, '€'), withUnit(50, '%'), withUnit(2, ' days')]).toEqual(['$72', '-€5', '50%', '2 days'])
  })
  const value = (f: string) => compileFormula(f, ['a'])({ a: 3 })
  test('arithmetic in the usual order', () => {
    expect(value('1 + 2 * a')).toBe(7)
    expect(value('-2^2')).toBe(-4)
    expect(value('2^-1')).toBe(0.5)
    expect(value('2^3^2')).toBe(512)
    expect(value('max(1, a, 2) % 2')).toBe(1)
    expect(formatNumber(value('1/0'))).toBe('–')
  })
  test('nothing else is run', () => {
    for (const f of ['alert(1)', 'constructor', 'a.b', 'toString(1)', '"x"', '1;2', '(1', 'a a', '__proto__', '('.repeat(100) + '1' + ')'.repeat(100)]) {
      expect(() => compileFormula(f, ['a'])).toThrow()
    }
  })
})

describe('pictures', () => {
  const at = (address: string, root: string | null = 'C:\\work\\game') => pictureSource(address, root)
  test('files in the open folder, data URLs, and web pictures that wait', () => {
    expect(at('art/dice.png')).toMatchObject({ kind: 'file', type: 'image/png' })
    expect(at('C:\\work\\game\\a.jpg')).toMatchObject({ kind: 'file', path: 'C:\\work\\game\\a.jpg' })
    expect(at('data:image/png;base64,AA==')).toMatchObject({ kind: 'data' })
    expect(at('https://example.com/a.png?x=1')).toMatchObject({ kind: 'web', host: 'example.com' })
  })
  test('nothing outside the folder or of another kind', () => {
    for (const address of ['../secret.png', 'a/%2e%2e/b.png', 'C:\\other\\a.png', '\\\\server\\share\\a.png', 'file:///c:/a.png', 'javascript:alert(1)', 'notes.txt']) {
      expect(at(address).kind).toBe('refused')
    }
    expect(at('a.png', null).kind).toBe('refused')
  })
})

describe('the registry', () => {
  const render = () => {}
  test('the last registration wins, and removing it brings the one before back', () => {
    const built = registerBlock('chat', true, { name: 'demo', render })
    const mine = registerBlock('notes', false, { name: 'demo', render, claude: 'A  demo\nblock.' })
    expect(blockFor('demo')?.plugin).toBe('notes')
    expect(blockNotes()).toEqual([{ name: 'demo', plugin: 'notes', use: 'A demo block.' }])
    mine.dispose()
    expect(blockFor('demo')?.plugin).toBe('chat')
    expect(blockNotes()).toEqual([])
    built.dispose()
    expect(blockFor('demo')).toBeUndefined()
  })
  test('names are checked', () => {
    expect(() => registerBlock('notes', false, { name: 'My Block', render })).toThrow()
  })
})

test('what the user changed in a block is kept by its text', () => {
  const saved = new Map<string, string>()
  const store = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) }
  blockState('checklist', '[ ] a', store).set([true])
  expect(blockState('checklist', '[ ] a', store).get()).toEqual([true])
  expect(blockState('checklist', '[ ] b', store).get()).toBeNull()
})
