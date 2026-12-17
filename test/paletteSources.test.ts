import { describe, expect, test } from 'bun:test'
import { askSources, cleanItems, SOURCE_LIMIT, type PaletteSourceEntry } from '../src/stores/paletteSources'

const source = (search: PaletteSourceEntry['search'], prefix = ''): PaletteSourceEntry => ({ id: 1, plugin: 'p', title: 'T', prefix, search, run: async () => {} })

describe('palette sources', () => {
  test('items need an id and a title, and at most the limit are kept', () => {
    const many = Array.from({ length: SOURCE_LIMIT + 5 }, (_, i) => ({ id: String(i), title: `t${i}` }))
    expect(cleanItems(many).length).toBe(SOURCE_LIMIT)
    expect(cleanItems([{ id: 'a', title: 'A', detail: 'd' }, { id: 'b' }, { title: 'c' }, null, { id: 'e', title: '' }])).toEqual([{ id: 'a', title: 'A', detail: 'd' }])
    expect(cleanItems('nope')).toEqual([])
  })

  test('a source without a prefix is asked about what was typed, but not about nothing', async () => {
    const seen: string[] = []
    const s = source(async (q) => (seen.push(q), [{ id: q, title: q }]))
    expect((await askSources([s], 'btn')).map((r) => r.items[0].id)).toEqual(['btn'])
    expect(await askSources([s], '  ')).toEqual([])
    expect(seen).toEqual(['btn'])
  })

  test('a source with a prefix is asked only then, and gets what follows it', async () => {
    const s = source(async (q) => [{ id: q, title: 'x' }], '.')
    expect(await askSources([s], 'btn')).toEqual([])
    expect((await askSources([s], '.btn'))[0].items[0].id).toBe('btn')
    expect((await askSources([s], '.'))[0].items[0].id).toBe('')
  })

  test('a source that throws or is too slow does not hold up the others', async () => {
    const bad = source(async () => {
      throw new Error('boom')
    })
    const slow = source(() => new Promise(() => {}))
    const good = source(async () => [{ id: 'g', title: 'good' }])
    const found = await askSources([bad, slow, good], 'q', 50)
    expect(found.map((r) => r.items[0].id)).toEqual(['g'])
  })
})
