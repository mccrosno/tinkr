import { expect, test } from 'bun:test'
// @ts-expect-error plain CommonJS
import { materialOf, themeSource, permits } from '../src/effects.cjs'
// @ts-expect-error plain CommonJS
import { iconSide, rgbaToBgra } from '../src/images.cjs'

test('effects become Windows materials', () => {
  expect(materialOf(null)).toBe('none')
  expect(materialOf({ effects: [] })).toBe('none')
  expect(materialOf({ effects: ['blur'] })).toBe('acrylic')
  expect(materialOf({ effects: ['acrylic'] })).toBe('acrylic')
  expect(materialOf({ effects: ['mica'] })).toBe('mica')
  expect(materialOf({ effects: ['tabbed'] })).toBe('none')
})

test('the theme follows the system unless told', () => {
  expect(themeSource('dark')).toBe('dark')
  expect(themeSource('light')).toBe('light')
  expect(themeSource(null)).toBe('system')
})

test('only the app page gets the few permissions it uses', () => {
  expect(permits('notifications', 'tinkr-app://localhost')).toBe(true)
  expect(permits('display-capture', 'tinkr-app://localhost')).toBe(true)
  expect(permits('geolocation', 'tinkr-app://localhost')).toBe(false)
  expect(permits('notifications', 'tinkr-app://localhost/')).toBe(true) // Electron's own spelling
  expect(permits('notifications', 'http://localhost:1420', 'http://localhost:1420')).toBe(true)
  expect(permits('notifications', 'https://example.com')).toBe(false)
  expect(permits('notifications', 'tinkr-plugin://localhost')).toBe(false)
})

test('icons are checked and swapped to BGRA', () => {
  expect(iconSide(new Array(16 * 16 * 4).fill(0))).toBe(16)
  expect(() => iconSide(new Array(7))).toThrow()
  expect([...rgbaToBgra([1, 2, 3, 4])]).toEqual([3, 2, 1, 4])
})
