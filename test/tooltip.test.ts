import { describe, expect, test } from 'bun:test'
import { placeTip, splitShortcut } from '../src/ui/tooltip'

describe('hover tips', () => {
  test('set a shortcut apart, and leave other brackets alone', () => {
    expect(splitShortcut('New chat (Ctrl+N)')).toEqual({ text: 'New chat', keys: 'Ctrl+N' })
    expect(splitShortcut('Plan review (changed)')).toEqual({ text: 'Plan review (changed)', keys: '' })
  })

  test('sit under the control, flip above at the bottom, and stay in the window', () => {
    const win = { width: 400, height: 300 }
    const tip = { width: 80, height: 20 }
    expect(placeTip({ left: 100, top: 10, width: 28, height: 28 }, tip, win)).toEqual({ left: 74, top: 45 })
    expect(placeTip({ left: 100, top: 270, width: 28, height: 28 }, tip, win).top).toBe(243)
    expect(placeTip({ left: 380, top: 10, width: 20, height: 20 }, tip, win).left).toBe(314)
    expect(placeTip({ left: 0, top: 10, width: 20, height: 20 }, tip, win).left).toBe(6)
  })
})
