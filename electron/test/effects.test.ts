import { expect, test } from 'bun:test'
// @ts-expect-error plain CommonJS
import { materialOf, themeSource, permits, originOf } from '../src/effects.cjs'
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
  expect(permits('pointerLock', 'tinkr-app://localhost')).toBe(true) // a game panel holding the mouse
  expect(permits('pointerLock', 'https://example.com')).toBe(false)
  expect(permits('geolocation', 'tinkr-app://localhost')).toBe(false)
  expect(permits('notifications', 'tinkr-app://localhost/')).toBe(true) // Electron's own spelling
  expect(permits('notifications', 'http://localhost:1420', 'http://localhost:1420')).toBe(true)
  expect(permits('notifications', 'https://example.com')).toBe(false)
  expect(permits('notifications', 'tinkr-plugin://localhost')).toBe(false)
})

test('the microphone is for the app page only, and only as audio', () => {
  const app = 'tinkr-app://localhost'
  expect(permits('media', app, null, { mediaTypes: ['audio'] })).toBe(true)
  expect(permits('media', `${app}/`, null, { mediaType: 'audio' })).toBe(true) // a check names one kind
  expect(permits('media', 'http://localhost:1420', 'http://localhost:1420', { mediaTypes: ['audio'] })).toBe(true)
  expect(permits('media', app, null, { mediaTypes: ['audio', 'video'] })).toBe(false) // a camera too
  expect(permits('media', app, null, { mediaTypes: ['video'] })).toBe(false)
  expect(permits('media', app, null, { mediaType: 'unknown' })).toBe(false)
  expect(permits('media', app, null, { mediaTypes: [] })).toBe(false)
  expect(permits('media', app)).toBe(false) // no details: nothing says what is wanted
  expect(permits('media', 'https://example.com', null, { mediaTypes: ['audio'] })).toBe(false)
  expect(permits('media', 'tinkr-plugin://localhost', null, { mediaTypes: ['audio'] })).toBe(false)
})

test('icons are checked and swapped to BGRA', () => {
  expect(iconSide(new Array(16 * 16 * 4).fill(0))).toBe(16)
  expect(() => iconSide(new Array(7))).toThrow()
  expect([...rgbaToBgra([1, 2, 3, 4])]).toEqual([3, 2, 1, 4])
})

test("the origin of the app's own address is not \"null\", and a web page's origin is unchanged", () => {
  expect(originOf('tinkr-app://localhost/index.html')).toBe('tinkr-app://localhost')
  expect(originOf('http://localhost:1420/')).toBe('http://localhost:1420')
  expect(originOf('https://example.com/a?b')).toBe('https://example.com')
  expect(originOf('nonsense')).toBe('')
  expect(permits('clipboard-sanitized-write', originOf('tinkr-app://localhost/index.html'))).toBe(true)
  expect(permits('clipboard-sanitized-write', originOf('https://example.com/'))).toBe(false)
})
