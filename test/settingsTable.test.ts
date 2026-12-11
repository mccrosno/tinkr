// The `table` setting: rows the user edits, kept as the columns say. A plugin reading one
// never sees a missing or unusable cell.

import { describe, expect, test } from 'bun:test'
import type { PluginManifest } from '../src/plugins/api'
import { declaredSettings, maxRowsOf, newRow, sameValue, settingValue, usableValue, type TableSetting } from '../src/plugins/settingsSchema'

const manifest = (...settings: unknown[]) => ({ settings }) as unknown as PluginManifest
const families = {
  key: 'families',
  label: 'Families',
  type: 'table',
  columns: [
    { key: 'name', label: 'Name', type: 'text' },
    { key: 'color', label: 'Color', type: 'color', default: '#cc3300' },
    { key: 'weight', label: 'Weight', type: 'number', min: 0, max: 10, default: 1 },
    { key: 'shown', label: 'Shown', type: 'boolean', default: true },
    { key: 'kind', label: 'Kind', type: 'select', options: ['tag', 'item'] },
  ],
  default: [{ name: 'Fire', color: '#cc3300', weight: 1, shown: true, kind: 'tag' }],
}
const table = () => declaredSettings(manifest(families)).settings[0] as TableSetting

describe('declaring a table', () => {
  test('is accepted with complete default rows', () => {
    const { settings, problems } = declaredSettings(manifest(families))
    expect(problems).toEqual([])
    expect(settings).toHaveLength(1)
  })

  test('an empty default is fine', () => {
    expect(declaredSettings(manifest({ ...families, default: [] })).problems).toEqual([])
  })

  test('needs columns, with their own keys, labels and types', () => {
    const left = (changes: Record<string, unknown>) => declaredSettings(manifest({ ...families, ...changes })).problems.join('\n')
    expect(left({ columns: undefined })).toContain('"columns" should list from 1 to 8 columns')
    expect(left({ columns: [] })).toContain('"columns" should list')
    expect(left({ columns: Array.from({ length: 9 }, (_, i) => ({ key: `c${i}`, label: 'x', type: 'text' })), default: [] })).toContain('from 1 to 8')
    expect(left({ columns: [{ key: 'a', label: 'A', type: 'text' }, { key: 'a', label: 'B', type: 'text' }], default: [] })).toContain('"a" is listed twice')
    expect(left({ columns: [{ key: '1a', label: 'A', type: 'text' }], default: [] })).toContain('needs a "key"')
    expect(left({ columns: [{ key: 'a', type: 'text' }], default: [] })).toContain('needs a "label"')
    expect(left({ columns: [{ key: 'a', label: 'A', type: 'slider' }], default: [] })).toContain('should be one of text, number, color, boolean, select')
    expect(left({ columns: [{ key: 'a', label: 'A', type: 'select' }], default: [] })).toContain('needs "options"')
    expect(left({ maxRows: 0 })).toContain('"maxRows" should be a number of at least 1')
  })

  test('a default that is not complete rows leaves it out', () => {
    expect(declaredSettings(manifest({ ...families, default: [{ name: 'Fire' }] })).settings).toEqual([])
    expect(declaredSettings(manifest({ ...families, default: 'x' })).problems.join('')).toContain('"default" should be a list of rows')
  })

  test('is refused where there is no room for one (a card template)', () => {
    const { settings, problems } = declaredSettings(manifest(families), { tables: false })
    expect(settings).toEqual([])
    expect(problems.join('')).toContain('a table can’t be used here')
  })
})

describe('reading a table', () => {
  test('the default until the user changes it', () => {
    expect(settingValue(table(), undefined)).toEqual(families.default)
  })

  test('rows are kept as the columns say: unknown keys dropped, gaps filled, numbers and options checked', () => {
    const rows = usableValue(table(), [
      { name: 'Growth', color: 'green', weight: 99, kind: 'planet', extra: 'x' },
      { name: 5, color: '#00ff00', weight: -3, shown: false, kind: 'item' },
      'not a row',
      null,
    ])
    expect(rows).toEqual([
      // "green" isn't "#rrggbb", 99 is over the max, "planet" isn't an option: the column's default.
      { name: 'Growth', color: '#cc3300', weight: 10, shown: true, kind: 'tag' },
      { name: '', color: '#00ff00', weight: 0, shown: false, kind: 'item' },
    ])
  })

  test('something that is not a list is not usable, so the default stands', () => {
    expect(usableValue(table(), 'x')).toBeUndefined()
    expect(usableValue(table(), { a: 1 })).toBeUndefined()
    expect(settingValue(table(), 'x')).toEqual(families.default)
    // But an empty list is the user removing every row.
    expect(settingValue(table(), [])).toEqual([])
  })

  test('is cut to maxRows', () => {
    const small = declaredSettings(manifest({ ...families, maxRows: 2 })).settings[0] as TableSetting
    expect(usableValue(small, [{}, {}, {}, {}])).toHaveLength(2)
    expect(maxRowsOf(small)).toBe(2)
    expect(maxRowsOf(table())).toBe(100)
    expect(maxRowsOf({ ...small, maxRows: 99999 })).toBe(500)
  })

  test('text is cut to a sane length', () => {
    expect((usableValue(table(), [{ name: 'x'.repeat(1000) }]) as { name: string }[])[0]!.name).toHaveLength(200)
  })
})

describe('the rest of a table setting', () => {
  test('a new row has every column at its default', () => {
    expect(newRow(table())).toEqual({ name: '', color: '#cc3300', weight: 1, shown: true, kind: 'tag' })
  })

  test('values are compared by content, so an unchanged table is not "changed"', () => {
    expect(sameValue([{ a: 1 }], [{ a: 1 }])).toBe(true)
    expect(sameValue([{ a: 1 }], [{ a: 2 }])).toBe(false)
    expect(sameValue(1, 1)).toBe(true)
    expect(sameValue('a', 'b')).toBe(false)
    expect(sameValue([], [])).toBe(true)
    expect(sameValue(null, [])).toBe(false)
  })
})
