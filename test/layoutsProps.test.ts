import { describe, expect, test } from 'bun:test'
import { resolveProps, type LayoutPropSpecs } from '../src/chat/layouts/props'

const specs: LayoutPropSpecs = {
  side: { enum: ['right', 'left'], default: 'right' },
  align: { enum: ['center', 'start', 'end'], default: 'center' },
  width: { number: [120, 480], default: 260 },
  wrap: { flag: true },
  label: { text: 8, default: 'none' },
}

describe('reading what follows a layout name', () => {
  test('nothing written gives every default', () => {
    expect(resolveProps('', specs)).toEqual({ side: 'right', align: 'center', width: 260, wrap: false, label: 'none' })
  })

  test('bare words set the first prop that takes them, in any order', () => {
    expect(resolveProps('left start', specs)).toMatchObject({ side: 'left', align: 'start' })
    expect(resolveProps('start left', specs)).toMatchObject({ side: 'left', align: 'start' })
    expect(resolveProps('LEFT', specs)).toMatchObject({ side: 'left' })
  })

  test('braces and key=value work too, with or without a space after the name', () => {
    expect(resolveProps('{side=left align=end width=300}', specs)).toMatchObject({ side: 'left', align: 'end', width: 300 })
    expect(resolveProps('side=left', specs)).toMatchObject({ side: 'left' })
  })

  test('a flag is on when named', () => {
    expect(resolveProps('wrap', specs).wrap).toBe(true)
    expect(resolveProps('{wrap=true}', specs).wrap).toBe(true)
    expect(resolveProps('{wrap=no}', specs).wrap).toBe(false)
  })

  test('a number is moved into its range; a word that is not a number is ignored', () => {
    expect(resolveProps('width=9000', specs).width).toBe(480)
    expect(resolveProps('width=5', specs).width).toBe(120)
    expect(resolveProps('width=wide', specs).width).toBe(260)
    expect(resolveProps('width=', specs).width).toBe(260)
  })

  test('text is quoted if it has spaces, cut short and cleaned of control characters', () => {
    expect(resolveProps('label="two words"', specs).label).toBe('two word')
    expect(resolveProps('label=ab\u0007cd', specs).label).toBe('abcd')
  })

  test('what nobody declared is dropped, and so is a value that does not fit', () => {
    const out = resolveProps('{side=up onclick=alert(1) color=red} nonsense', specs)
    expect(out).toEqual({ side: 'right', align: 'center', width: 260, wrap: false, label: 'none' })
  })

  test('a layout with no props takes nothing', () => {
    expect(resolveProps('left width=3')).toEqual({})
  })

  test('only so much of a long line is read', () => {
    expect(resolveProps(`${'x '.repeat(500)} left`, specs).side).toBe('right')
  })
})
