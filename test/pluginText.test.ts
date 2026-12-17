import { describe, expect, test } from 'bun:test'
import { EditorState } from '@codemirror/state'
import { collectMarks, completionResult, decorationFor, markAttributes, MAX_MARKS } from '../src/editor/pluginText'
import type { DecoratorEntry } from '../src/stores/editorExtras'
import { inScope } from '../src/stores/editorExtras'
import type { TextMark } from '../src/plugins/api'

const entry = (decorate: DecoratorEntry['decorate'], scope: DecoratorEntry['scope'] = 'viewport'): DecoratorEntry => ({ id: 1, plugin: 'test', languages: null, extensions: null, scope, strikes: 0, off: false, what: 'decorator "t"', decorate })
const state = (text: string) => EditorState.create({ doc: text })
const all = (text: string) => [{ from: 0, to: text.length }]
/** What the decorations amount to, as [from, to] pairs. */
const spans = (set: ReturnType<typeof collectMarks>) => {
  const out: [number, number][] = []
  set.between(0, 1_000_000, (from, to) => void out.push([from, to]))
  return out
}

describe('plugin decorations', () => {
  test('a stretch with a class becomes a mark; one with nothing to draw is dropped', () => {
    const text = 'let x = 1'
    const set = collectMarks(state(text), all(text), [entry(() => [{ from: 0, to: 3, className: 'kw' }, { from: 4, to: 5 }])], '/a.js', 'javascript')
    expect(spans(set)).toEqual([[0, 3]])
  })

  test('positions that are wrong, outside the screen or backwards are dropped, not thrown', () => {
    const text = 'abcdef'
    const marks: TextMark[] = [
      { from: -1, to: 2, className: 'a' },
      { from: 2, to: 99, className: 'a' },
      { from: 4, to: 2, className: 'a' },
      { from: 1.5, to: 2, className: 'a' },
      { from: 1, to: 3, className: 'ok' },
    ]
    expect(spans(collectMarks(state(text), all(text), [entry(() => marks)], '/a', 'text'))).toEqual([[1, 3]])
    // Only the lines on screen: a mark past them is not drawn.
    expect(spans(collectMarks(state('ab\ncd\nef'), [{ from: 0, to: 2 }], [entry(() => [{ from: 3, to: 5, className: 'x' }])], '/a', 'text'))).toEqual([])
  })

  test('a widget sits at a point; replacing text with a line break in it is refused', () => {
    const text = 'a\nb'
    const make = () => document.createElement('span')
    const at = decorationFor({ from: 1, widget: { create: make, key: 'k' } }, text.length, () => false)
    expect(at?.from).toBe(1)
    expect(at?.to).toBe(1)
    expect(decorationFor({ from: 0, to: 3, widget: { create: make, replace: true } }, text.length, () => true)).toBeNull()
    expect(decorationFor({ from: 0, to: 1, widget: { create: make, replace: true } }, text.length, () => false)?.to).toBe(1)
    expect(decorationFor({ from: 0, widget: { create: 'no' as never } }, text.length, () => false)).toBeNull()
  })

  test('marks are sorted for the editor even when a plugin gives them out of order', () => {
    const text = 'abcdef'
    const set = collectMarks(state(text), all(text), [entry(() => [{ from: 4, to: 5, className: 'b' }, { from: 0, to: 1, className: 'a' }])], '/a', 'text')
    expect(spans(set)).toEqual([[0, 1], [4, 5]])
  })

  test('a decorator that returns something else, or fails, draws nothing and stops nothing', () => {
    const text = 'abc'
    const good = entry(() => [{ from: 0, to: 1, className: 'ok' }])
    const notAList = entry(() => 'nope' as never)
    const throws = entry(() => {
      throw new Error('boom')
    })
    expect(spans(collectMarks(state(text), all(text), [notAList, throws, good], '/a', 'text'))).toEqual([[0, 1]])
  })

  test('the number of marks is capped', () => {
    const text = 'x'.repeat(MAX_MARKS + 500)
    const many = entry(() => Array.from({ length: MAX_MARKS + 500 }, (_, i) => ({ from: i, to: i + 1, className: 'm' })))
    expect(spans(collectMarks(state(text), all(text), [many], '/a', 'text')).length).toBe(MAX_MARKS)
  })

  test('the decorator is told what it needs to find indentation or words', () => {
    const text = '  a\n    b'
    let seen: { text: string; line: number; lang: string } | null = null
    collectMarks(state(text), all(text), [entry((c) => {
      seen = { text: c.text(0, 3), line: c.lineAt(6).number, lang: c.language }
      return []
    })], '/a.html', 'html')
    expect(seen as unknown).toEqual({ text: '  a', line: 2, lang: 'html' })
  })

  test('only harmless attributes get through', () => {
    expect(markAttributes({ style: 'color: red', title: 'hi', attributes: { 'data-x': '1', onclick: 'steal()', role: 'note', 'aria-label': 'l', href: 'x' } })).toEqual({
      'data-x': '1',
      role: 'note',
      'aria-label': 'l',
      style: 'color: red',
      title: 'hi',
    })
  })
})

describe('whole-document decorators', () => {
  const make = () => document.createElement('span')

  test('may replace text across line breaks; the viewport kind may not', () => {
    const text = ['import {', '  a,', '  b,', '} from "x"'].join('\n')
    const chip = { from: 0, to: text.length, widget: { create: make, replace: true, key: 'chip' } }
    expect(spans(collectMarks(state(text), all(text), [entry(() => [chip], 'document')], '/a.js', 'javascript', 'document'))).toEqual([[0, text.length]])
    expect(spans(collectMarks(state(text), all(text), [entry(() => [chip])], '/a.js', 'javascript', 'viewport'))).toEqual([])
  })

  test('block widgets come only from the whole-document kind', () => {
    const text = ['a', 'b'].join('\n')
    const block = { from: 2, widget: { create: make, block: true, side: -1 as const } }
    expect(decorationFor(block, text.length, () => false, 'document')?.value.spec.block).toBe(true)
    expect(decorationFor(block, text.length, () => false, 'viewport')?.value.spec.block).toBeUndefined()
  })

  test('it is given the whole file, however long, in one range', () => {
    const text = 'x\n'.repeat(500)
    let seen = 0
    collectMarks(state(text), [{ from: 0, to: text.length }], [entry((c) => ((seen = c.ranges.length * 1000 + c.length), []), 'document')], '/a', 'text', 'document')
    expect(seen).toBe(1000 + text.length)
  })
})

describe('big files', () => {
  test('a whole-document decorator over a 2 MB file is capped and done quickly', () => {
    const line = 'const value = compute(alpha, beta, gamma) // vowels everywhere\n'
    const text = line.repeat(Math.ceil((2 * 1024 * 1024) / line.length))
    const scan = entry(
      ({ text: slice, length }) => [...slice(0, length).matchAll(/[aeiou]/g)].map((m) => ({ from: m.index, to: m.index + 1, className: 'v' })),
      'document',
    )
    const started = performance.now()
    const set = collectMarks(state(text), [{ from: 0, to: text.length }], [scan], '/big.js', 'javascript', 'document')
    const took = performance.now() - started
    expect(spans(set).length).toBe(MAX_MARKS)
    // Not a benchmark: it says the work is in the seconds at worst, not minutes, even on a slow machine.
    expect(took).toBeLessThan(5000)
  })

  test('the lines on screen of a big file cost the same as a small one', () => {
    const text = 'let x = 1\n'.repeat(300_000)
    const visible = [{ from: 1000, to: 1000 + 'let x = 1\n'.length * 80 }]
    const seen: number[] = []
    const started = performance.now()
    collectMarks(state(text), visible, [entry((c) => (seen.push(c.text(c.ranges[0].from, c.ranges[0].to).length), []))], '/big.js', 'javascript')
    expect(seen[0]).toBe(visible[0].to - visible[0].from)
    expect(performance.now() - started).toBeLessThan(500)
  })
})

describe('which files a plugin applies to', () => {
  test('by language, by ending, either, or everything', () => {
    expect(inScope({ languages: null, extensions: null }, '/a/b.txt', 'text')).toBe(true)
    expect(inScope({ languages: ['html'], extensions: null }, '/a/b.html', 'html')).toBe(true)
    expect(inScope({ languages: ['html'], extensions: null }, '/a/b.cshtml', 'razor')).toBe(false)
    expect(inScope({ languages: ['html'], extensions: ['cshtml'] }, '/a/B.CSHTML', 'razor')).toBe(true)
  })
})

describe('plugin suggestions', () => {
  test('a good answer becomes options; bad parts are dropped', () => {
    const result = completionResult({ from: 3, options: [{ label: 'btn', detail: 'app.css', type: 'class', boost: 500 }, { label: '' }, { nope: 1 }, { label: 'card', apply: 'card ' }] }, 10)
    expect(result?.from).toBe(3)
    expect(result?.options.map((o) => o.label)).toEqual(['btn', 'card'])
    expect(result?.options[0].boost).toBe(99)
    expect(result?.options[1].apply).toBe('card ')
  })

  test('an answer that starts after the cursor, or has no options, is nothing', () => {
    expect(completionResult({ from: 11, options: [{ label: 'a' }] }, 10)).toBeNull()
    expect(completionResult({ from: 2, options: [] }, 10)).toBeNull()
    expect(completionResult(null, 10)).toBeNull()
    expect(completionResult('x', 10)).toBeNull()
  })

  test('validFor is a regular expression from the plugin, and a broken one falls back', () => {
    expect((completionResult({ from: 0, options: [{ label: 'a' }], validFor: '^[\\w.-]*$' }, 5)?.validFor as RegExp).test('a.b-c')).toBe(true)
    expect((completionResult({ from: 0, options: [{ label: 'a' }], validFor: '(' }, 5)?.validFor as RegExp).test('ab')).toBe(true)
  })
})
