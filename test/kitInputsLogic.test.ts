// The input components' pure parts, without a page: number parsing and stepping, filtering
// and highlighting suggestions, placing the list, and splitting and checking tags.

import { describe, expect, test } from 'bun:test'
import { LIST_MARGIN, filterItems, highlightParts, normalizeItems, placeList, type Item } from '../src/kit/components/combobox'
import { decimalsOf, formatNumber, normalizeQuick, parseNumber, roundTo, rulesOf, settle, stepFrom } from '../src/kit/components/stepper'
import { normalizeTags, resolveTag, sameTags, splitTags } from '../src/kit/components/tagInput'

const items = (...labels: string[]): Item[] => labels.map((l) => ({ value: l, label: l }))
const labels = (ms: { item: Item }[]) => ms.map((m) => m.item.label)

describe('number stepper maths', () => {
  test('decimals of a step', () => {
    expect(decimalsOf(1)).toBe(0)
    expect(decimalsOf(0.25)).toBe(2)
    expect(decimalsOf(0.1)).toBe(1)
    expect(decimalsOf(1e-7)).toBe(7)
    expect(decimalsOf(1.5e-7)).toBe(8)
    expect(decimalsOf(1e21)).toBe(0)
    expect(decimalsOf(Number.NaN)).toBe(0)
  })
  test('parsing what is typed', () => {
    expect(parseNumber('12')).toBe(12)
    expect(parseNumber('  -3.5 ')).toBe(-3.5)
    expect(parseNumber('−4')).toBe(-4)
    expect(parseNumber('.5')).toBe(0.5)
    expect(parseNumber('5.')).toBe(5)
    expect(parseNumber('1e3')).toBe(1000)
    expect(parseNumber('1,000')).toBe(1000)
    expect(parseNumber('12,345,678.5')).toBe(12345678.5)
    expect(parseNumber('1,5')).toBe(1.5)
    expect(parseNumber('0,125')).toBe(0.125)
    expect(parseNumber('12 px', 'px')).toBe(12)
    expect(parseNumber('12PX', 'px')).toBe(12)
    expect(parseNumber('15 runs', 'runs')).toBe(15)
    for (const bad of ['', ' ', '-', 'abc', '1.2.3', '--1', '1e', '0x10', 'Infinity']) expect(parseNumber(bad)).toBeNull()
    expect(parseNumber('12 kg', 'px')).toBeNull()
  })
  test('rounding and limits', () => {
    const rules = { step: 0.1, precision: 1 }
    expect(settle(0.1 + 0.2, rules)).toBe(0.3)
    expect(settle(1.26, { step: 0.1, precision: 1, max: 1.25 })).toBe(1.25)
    expect(settle(-5, { step: 1, precision: 0, min: 0 })).toBe(0)
    expect(Object.is(roundTo(-0.0001, 2), 0)).toBe(true)
  })
  test('stepping, from nothing and up to a limit', () => {
    expect(stepFrom(undefined, 1, 1, { step: 1, precision: 0, min: 10 })).toBe(10)
    expect(stepFrom(undefined, -1, 1, { step: 1, precision: 0 })).toBe(0)
    expect(stepFrom(5, 1, 10, { step: 1, precision: 0, max: 12 })).toBe(12)
    expect(stepFrom(0.2, 1, 1, { step: 0.1, precision: 1 })).toBe(0.3)
    expect(stepFrom(1, -1, 1, { step: 0.25, precision: 2 })).toBe(0.75)
  })
  test('formatting with fixed decimals', () => {
    expect(formatNumber(2, 2)).toBe('2.00')
    expect(formatNumber(200, 0)).toBe('200')
    expect(formatNumber(undefined, 2)).toBe('')
  })
  test('rules from props: a positive step, precision from the step unless given', () => {
    expect(rulesOf({ step: 0.25 })).toEqual({ step: 0.25, precision: 2, min: undefined, max: undefined })
    expect(rulesOf({ step: -1 }).step).toBe(1)
    expect(rulesOf({ step: 0.5, precision: 3.6 }).precision).toBe(4)
    expect(rulesOf({ precision: 99 }).precision).toBe(10)
  })
  test('quick picks keep numbers only', () => {
    expect(normalizeQuick([1, '2', 'x', Number.NaN, 3, null])).toEqual([1, 2, 3])
    expect(normalizeQuick('nope')).toEqual([])
    expect(normalizeQuick(Array.from({ length: 50 }, (_v, i) => i))).toHaveLength(24)
  })
})

describe('combobox filtering', () => {
  test('items may be strings, numbers or objects; bad ones are dropped', () => {
    expect(normalizeItems(['a', 2, { value: 'x', label: 'X', detail: 'd' }, { value: 'y' }, { value: null }, { nope: 1 }, null, Number.NaN])).toEqual([
      { value: 'a', label: 'a' },
      { value: '2', label: '2' },
      { value: 'x', label: 'X', detail: 'd' },
      { value: 'y', label: 'y' },
    ])
    expect(normalizeItems('nope')).toEqual([])
  })
  test('contains: the label starting with it first, then shorter, then list order', () => {
    const found = filterItems(items('Banana', 'Pineapple', 'apple pie', 'Apple', 'Grape'), 'app', 'contains', 50)
    expect(labels(found)).toEqual(['Apple', 'apple pie', 'Pineapple'])
    expect(found.map((m) => m.ranges)).toEqual([[[0, 3]], [[0, 3]], [[4, 7]]])
    expect(found[0]!.index).toBe(3)
  })
  test('a word starting with it ranks above a match inside a word', () => {
    expect(labels(filterItems(items('Xsim', 'lutrosis-sim', 'simple'), 'sim', 'contains', 50))).toEqual(['simple', 'lutrosis-sim', 'Xsim'])
    // The highlighted occurrence is the one at the word start.
    expect(filterItems(items('basil-bas'), 'bas', 'contains', 5)[0]!.ranges).toEqual([[0, 3]])
    expect(filterItems(items('abas bas'), 'bas', 'contains', 5)[0]!.ranges).toEqual([[5, 8]])
  })
  test('prefix only keeps labels that start with it; case is ignored', () => {
    expect(labels(filterItems(items('Apple', 'Pineapple', 'APPLE PIE'), 'apple', 'prefix', 50))).toEqual(['Apple', 'APPLE PIE'])
  })
  test('fuzzy: letters in order, after any contains match, tightest first', () => {
    const found = filterItems(items('cargo.toml', 'config.json', 'cfg', 'c-f-g-long'), 'cfg', 'fuzzy', 50)
    // "cfg" contains it; then c-f-g (spread over 5 letters) before config.json (over 6).
    expect(labels(found)).toEqual(['cfg', 'c-f-g-long', 'config.json'])
    expect(found[2]!.ranges).toEqual([[0, 1], [3, 4], [5, 6]])
    expect(filterItems(items('config'), 'c f', 'fuzzy', 5)).toHaveLength(1)
  })
  test('an empty query or mode none keeps the list in order, capped', () => {
    const many = items(...Array.from({ length: 500 }, (_v, i) => `item ${i}`))
    expect(filterItems(many, '', 'contains', 10)).toHaveLength(10)
    expect(filterItems(many, '   ', 'contains', 1000)).toHaveLength(200)
    const none = filterItems(items('b', 'a'), 'zzz', 'none', 50)
    expect(labels(none)).toEqual(['b', 'a'])
    expect(none[0]!.ranges).toEqual([])
    expect(filterItems(many, 'item', 'contains', 0)).toEqual([])
  })
  test('ties keep list order (the sort is stable)', () => {
    expect(labels(filterItems(items('xb', 'xa', 'xc'), 'x', 'contains', 50))).toEqual(['xb', 'xa', 'xc'])
  })
  test('a label whose lowercase changes length matches but is not highlighted', () => {
    const found = filterItems(items('İstanbul'), 'stan', 'contains', 5)
    expect(found).toHaveLength(1)
    expect(found[0]!.ranges).toEqual([])
  })
  test('highlight pieces: merged, clamped and in order', () => {
    expect(highlightParts('Pineapple', [[4, 7]])).toEqual([
      { text: 'Pine', mark: false },
      { text: 'app', mark: true },
      { text: 'le', mark: false },
    ])
    expect(highlightParts('abcdef', [[3, 5], [0, 1], [4, 6]])).toEqual([
      { text: 'a', mark: true },
      { text: 'bc', mark: false },
      { text: 'def', mark: true },
    ])
    expect(highlightParts('abc', [[-3, 1], [2, 99], [2, 2]])).toEqual([
      { text: 'a', mark: true },
      { text: 'b', mark: false },
      { text: 'c', mark: true },
    ])
    expect(highlightParts('abc', [])).toEqual([{ text: 'abc', mark: false }])
    expect(highlightParts('', [])).toEqual([{ text: '', mark: false }])
  })
})

describe('placing the suggestion list', () => {
  const win = { width: 1000, height: 800 }
  test('under the field, as wide as it, at most 40% of the window tall', () => {
    const p = placeList({ left: 100, top: 100, bottom: 130, width: 200 }, { width: 0, height: 1000 }, win)
    expect(p).toEqual({ side: 'below', left: 100, width: 200, top: 134, bottom: null, maxHeight: 320, offscreen: false })
  })
  test('at least 160 wide, and kept inside the window', () => {
    expect(placeList({ left: 100, top: 100, bottom: 130, width: 80 }, { width: 0, height: 50 }, win).width).toBe(160)
    expect(placeList({ left: 950, top: 100, bottom: 130, width: 200 }, { width: 0, height: 50 }, win).left).toBe(1000 - LIST_MARGIN - 200)
    const tiny = placeList({ left: 30, top: 10, bottom: 40, width: 200 }, { width: 0, height: 50 }, { width: 100, height: 800 })
    expect(tiny.width).toBe(100 - 2 * LIST_MARGIN)
    expect(tiny.left).toBe(LIST_MARGIN)
  })
  test('above when it does not fit below and there is more room above; it then grows upwards', () => {
    const p = placeList({ left: 0, top: 700, bottom: 730, width: 300 }, { width: 0, height: 300 }, win)
    expect(p.side).toBe('above')
    expect(p.top).toBeNull()
    expect(p.bottom).toBe(800 - 700 + 4)
    expect(p.maxHeight).toBe(320)
  })
  test('below, shortened, when below has as much room as above', () => {
    const p = placeList({ left: 0, top: 40, bottom: 60, width: 200 }, { width: 0, height: 300 }, { width: 400, height: 100 })
    expect(p.side).toBe('below')
    expect(p.maxHeight).toBe(28)
  })
  test('a short list stays below even near the bottom if it fits', () => {
    expect(placeList({ left: 0, top: 700, bottom: 730, width: 300 }, { width: 0, height: 40 }, win).side).toBe('below')
  })
  test('a field scrolled out of the window is offscreen', () => {
    expect(placeList({ left: 0, top: -40, bottom: -5, width: 100 }, { width: 0, height: 40 }, win).offscreen).toBe(true)
    expect(placeList({ left: 0, top: 900, bottom: 930, width: 100 }, { width: 0, height: 40 }, win).offscreen).toBe(true)
    expect(placeList({ left: 0, top: 0, bottom: 0, width: 0 }, { width: 0, height: 0 }, win).offscreen).toBe(false)
  })
})

describe('tags', () => {
  test('splitting at separators keeps the unfinished rest', () => {
    expect(splitTags('a, b,,c', ',')).toEqual({ done: ['a', 'b'], rest: 'c' })
    expect(splitTags('a,b,', ',')).toEqual({ done: ['a', 'b'], rest: '' })
    expect(splitTags('abc', ',')).toEqual({ done: [], rest: 'abc' })
    expect(splitTags('a;b c', '; ')).toEqual({ done: ['a', 'b'], rest: 'c' })
    expect(splitTags('a,b', '')).toEqual({ done: [], rest: 'a,b' })
  })
  test('which tag typed text adds', () => {
    const suggestions = [{ value: 'unit.tank', label: 'Tank' }, { value: 'unit.scout', label: 'Scout' }]
    const base = { tags: ['a'], suggestions, allowNew: true, duplicates: false, max: 0 }
    expect(resolveTag('  foo ', base)).toBe('foo')
    expect(resolveTag('   ', base)).toBeNull()
    expect(resolveTag('a', base)).toBeNull()
    expect(resolveTag('a', { ...base, duplicates: true })).toBe('a')
    expect(resolveTag('b', { ...base, max: 1 })).toBeNull()
    expect(resolveTag('tank', base)).toBe('unit.tank')
    expect(resolveTag('UNIT.SCOUT', { ...base, allowNew: false })).toBe('unit.scout')
    expect(resolveTag('xyz', { ...base, allowNew: false })).toBeNull()
  })
  test('tags are non-empty strings; comparing by content', () => {
    expect(normalizeTags(['a', '', 3, null, { x: 1 }, Number.NaN])).toEqual(['a', '3'])
    expect(normalizeTags('a')).toEqual([])
    expect(sameTags(['a', 'b'], ['a', 'b'])).toBe(true)
    expect(sameTags(['a', 'b'], ['b', 'a'])).toBe(false)
    expect(sameTags(['a'], ['a', 'a'])).toBe(false)
  })
})
