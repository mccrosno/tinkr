import { describe, expect, test } from 'bun:test'
import { isPageShortcut, keepsPageMenu, wouldOpen } from '../src/app/windowGuards'

const key = (key: string, code: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {}) =>
  ({ key, code, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, altKey: !!mods.alt, metaKey: false })

describe('keys that would reload or print the page', () => {
  test('every spelling of reload, and print', () => {
    expect(isPageShortcut(key('F5', 'F5'))).toBe(true)
    expect(isPageShortcut(key('F5', 'F5', { ctrl: true }))).toBe(true)
    expect(isPageShortcut(key('r', 'KeyR', { ctrl: true }))).toBe(true)
    expect(isPageShortcut(key('R', 'KeyR', { ctrl: true, shift: true }))).toBe(true)
    expect(isPageShortcut(key('p', 'KeyP', { ctrl: true }))).toBe(true)
  })

  test("Tinkr's own keys are left alone", () => {
    expect(isPageShortcut(key('P', 'KeyP', { ctrl: true, shift: true }))).toBe(false)
    expect(isPageShortcut(key('r', 'KeyR'))).toBe(false)
    expect(isPageShortcut(key('f', 'KeyF', { ctrl: true }))).toBe(false)
  })
})

describe('drags that would replace the window', () => {
  const nowhere = { textBox: false, takesFiles: false }
  const textBox = { textBox: true, takesFiles: false }
  const editor = { textBox: true, takesFiles: true }

  test('files, and links, dropped on the window', () => {
    expect(wouldOpen(['Files'], nowhere)).toBe(true)
    expect(wouldOpen(['text/uri-list', 'text/plain'], nowhere)).toBe(true)
  })

  test('a text box takes a link but not a file', () => {
    expect(wouldOpen(['text/uri-list', 'text/plain'], textBox)).toBe(false)
    expect(wouldOpen(['Files'], textBox)).toBe(true)
  })

  test('the editor and file inputs take their own', () => {
    expect(wouldOpen(['Files'], editor)).toBe(false)
  })

  test('dragged text and drags of our own are untouched', () => {
    expect(wouldOpen(['text/plain'], nowhere)).toBe(false)
    expect(wouldOpen(['application/x-tinkr-panel'], nowhere)).toBe(false)
  })
})

test('the page menu stays only for pasting and copying', () => {
  expect(keepsPageMenu({ textBox: false, selection: false })).toBe(false)
  expect(keepsPageMenu({ textBox: true, selection: false })).toBe(true)
  expect(keepsPageMenu({ textBox: false, selection: true })).toBe(true)
})
