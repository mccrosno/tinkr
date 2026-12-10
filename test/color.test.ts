import { describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { hexToHsv, hsvToHex, parseHex } from '../src/app/color'
import { checkMode, checkSwatches, checkSwatchGroup } from '../src/app/colorExtras'
import { useColorExtras } from '../src/stores/colorExtras'

describe('the color picker', () => {
  test('reads what someone types', () => {
    expect(parseHex(' #E0A100 ')).toBe('#e0a100')
    expect(parseHex('fa0')).toBe('#ffaa00')
    for (const bad of ['', '#12', '#12345', 'red', '#gggggg']) expect(parseHex(bad)).toBeNull()
  })

  test('knows where a color sits', () => {
    expect(hexToHsv('#ff0000')).toEqual({ h: 0, s: 1, v: 1 })
    expect(hexToHsv('#00ff00').h).toBe(120)
    expect(hexToHsv('#0000ff').h).toBe(240)
    expect(hexToHsv('#000000')).toEqual({ h: 0, s: 0, v: 0 })
    expect(hsvToHex({ h: 360, s: 1, v: 1 })).toBe('#ff0000')
  })

  test('gives back the color it was given', () => {
    for (let n = 0; n <= 0xffffff; n += 4099) {
      const hex = `#${n.toString(16).padStart(6, '0')}`
      expect(hsvToHex(hexToHsv(hex))).toBe(hex)
    }
  })
})

describe('what plugins add to the picker', () => {
  test('swatches are checked and tidied', () => {
    expect(checkSwatches(['#F00', { color: '00ff00', name: 'Leaf' }])).toEqual([
      { color: '#ff0000', name: '#ff0000' },
      { color: '#00ff00', name: 'Leaf' },
    ])
    expect(() => checkSwatches(['red'])).toThrow('not a color')
    expect(() => checkSwatches(Array(49).fill('#000000'))).toThrow('at most 48')
    expect(() => checkSwatchGroup({ id: 'a', title: ' ', colors: [] })).toThrow('title')
  })

  test('a mode needs a name and a way to draw', () => {
    expect(() => checkMode({ id: 'rgb', title: 'RGB' } as never)).toThrow('mount')
    expect(() => checkMode({ id: '', title: 'RGB', mount() {} })).toThrow('id')
  })

  test('are listed until their plugin takes them away, and keep the chosen tab', () => {
    setActivePinia(createPinia())
    const extras = useColorExtras()
    const group = extras.addSwatches({ plugin: 'p', title: 'Mine', colors: [] })
    group.set([{ color: '#112233', name: 'Ink' }])
    expect(extras.swatches[0]!.colors[0]!.name).toBe('Ink')
    const mode = extras.addMode({ key: 'p.rgb', plugin: 'p', title: 'RGB', mount: () => () => {} })
    extras.chosen = 'p.rgb'
    group.dispose()
    mode.dispose()
    expect([extras.swatches.length, extras.modes.length, extras.chosen]).toEqual([0, 0, 'p.rgb'])
  })
})
