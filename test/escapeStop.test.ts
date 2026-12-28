import { expect, test } from 'bun:test'
import { escapeStop } from '../src/chat/escapeStop'

const counting = (waitMs?: number) => {
  let stops = 0
  return { ...escapeStop(() => stops++, waitMs), stops: () => stops }
}

test('one press only warns, the second stops', () => {
  const esc = counting()
  esc.press()
  expect(esc.armed.value).toBe(true)
  expect(esc.stops()).toBe(0)
  esc.press()
  expect(esc.armed.value).toBe(false)
  expect(esc.stops()).toBe(1)
})

test('a second press that comes too late only warns again', async () => {
  const esc = counting(5)
  esc.press()
  await Bun.sleep(30)
  expect(esc.armed.value).toBe(false)
  esc.press()
  expect(esc.stops()).toBe(0)
  esc.disarm()
})

test('disarming forgets the first press', () => {
  const esc = counting()
  esc.press()
  esc.disarm()
  esc.press()
  expect(esc.stops()).toBe(0)
  esc.disarm()
})
