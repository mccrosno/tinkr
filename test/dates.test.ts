import { describe, expect, test } from 'bun:test'
import { dayGroup, groupByDay, timeAgo } from '../src/chat/dates'

describe('chat dates', () => {
  const now = new Date(2026, 10, 27, 10, 0).getTime()
  const at = (day: number, hour: number) => new Date(2026, 10, day, hour, 0).getTime()

  test('groups follow the calendar day, not 24 hour periods', () => {
    expect(dayGroup(at(27, 0), now)).toBe('Today')
    expect(dayGroup(at(26, 23), now)).toBe('Yesterday')
    expect(dayGroup(at(26, 0), now)).toBe('Yesterday')
    expect(dayGroup(at(25, 23), now)).toBe('Earlier')
  })

  test('only groups with chats are listed, newest first', () => {
    const chats = [at(27, 9), at(27, 8), at(20, 8)].map((lastModified) => ({ lastModified }))
    expect(groupByDay(chats, now).map((g) => [g.label, g.chats.length])).toEqual([['Today', 2], ['Earlier', 1]])
    expect(groupByDay([], now)).toEqual([])
  })

  test('time ago', () => {
    expect(timeAgo(now - 20_000, now)).toBe('now')
    expect(timeAgo(now - 5 * 60_000, now)).toBe('5 min ago')
    expect(timeAgo(now - 2 * 3_600_000, now)).toBe('2 h ago')
    expect(timeAgo(now - 25 * 3_600_000, now)).toBe('Yesterday')
    expect(timeAgo(now - 3 * 86_400_000, now)).toBe('3 days ago')
    expect(timeAgo(now - 30 * 86_400_000, now)).toMatch(/28/)
  })
})
