// Tinkr's shortcuts as Windows virtual key codes, for the ones the browser view takes
// from the page while it has the keyboard (test/browser.test.ts).

import type { KeyEvent } from '../app/keys'

/** As `browser_keys` and the `key` event have it. */
export interface Chord {
  key: number
  ctrl: boolean
  shift: boolean
  alt: boolean
}

const NAMED: Record<string, number> = {
  backspace: 0x08, tab: 0x09, enter: 0x0d, escape: 0x1b, space: 0x20, pageup: 0x21, pagedown: 0x22,
  end: 0x23, home: 0x24, arrowleft: 0x25, arrowup: 0x26, arrowright: 0x27, arrowdown: 0x28,
  insert: 0x2d, delete: 0x2e, ';': 0xba, '=': 0xbb, plus: 0xbb, ',': 0xbc, '-': 0xbd, '.': 0xbe,
  '/': 0xbf, '`': 0xc0, '[': 0xdb, '\\': 0xdc, ']': 0xdd, "'": 0xde,
}

function keyCode(name: string): number | null {
  if (/^[a-z0-9]$/.test(name)) return name.toUpperCase().charCodeAt(0)
  const f = /^f([1-9]|1[0-9]|2[0-4])$/.exec(name)
  if (f) return 0x6f + Number(f[1])
  return NAMED[name] ?? null
}

/** "ctrl+shift+p" (normalized, see app/keys.ts) as a chord, or null for a key it can't name. */
export function chordOf(binding: string): Chord | null {
  const parts = binding.split('+')
  const key = keyCode(parts.pop() ?? '')
  if (key === null) return null
  return { key, ctrl: parts.includes('ctrl'), shift: parts.includes('shift'), alt: parts.includes('alt') }
}

/** The key event a forwarded chord stands for, so it can be matched like any other. */
export function keyEventOf(chord: Chord): KeyEvent | null {
  let name = Object.keys(NAMED).find((n) => NAMED[n] === chord.key)
  if (chord.key >= 0x30 && chord.key <= 0x5a) name = String.fromCharCode(chord.key).toLowerCase()
  else if (chord.key >= 0x70 && chord.key <= 0x87) name = `f${chord.key - 0x6f}`
  if (!name) return null
  return { ctrlKey: chord.ctrl, metaKey: false, altKey: chord.alt, shiftKey: chord.shift, key: name, code: '' }
}
