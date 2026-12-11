import { describe, expect, test } from 'bun:test'
import { followAfterFold, followAfterScroll } from '../src/chat/follow'

const at = (scrollTop: number, scrollHeight = 1000) => ({ scrollTop, scrollHeight, clientHeight: 400 })

describe('following the chat', () => {
  test('stops on any scroll up, even a small one', () => {
    expect(followAfterScroll(true, at(590), 600)).toBe(false)
    expect(followAfterScroll(true, at(100), 600)).toBe(false)
  })

  test('starts again near the end', () => {
    expect(followAfterScroll(false, at(570), 500)).toBe(true)
    expect(followAfterScroll(false, at(600), 500)).toBe(true)
    expect(followAfterScroll(false, at(300), 200)).toBe(false)
  })

  test('keeps going when the reply grew between the jump and its scroll event', () => {
    expect(followAfterScroll(true, at(600, 1500), 500)).toBe(true)
  })

  test('keeps going when something shrank and the browser moved the view up to the end', () => {
    expect(followAfterScroll(true, at(500, 900), 600)).toBe(true)
  })

  test('after folding something open or shut, only where the view is counts', () => {
    expect(followAfterFold(at(600, 1300))).toBe(false)
    expect(followAfterFold(at(600))).toBe(true)
  })
})
