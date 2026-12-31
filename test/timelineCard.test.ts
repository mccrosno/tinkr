import { describe, expect, test } from 'bun:test'
import { parseFence } from '../shared/data/query'
import {
  formatRange,
  formatWhen,
  isDataTimeline,
  lasting,
  layoutTimeline,
  parseTimeline,
  parseWhen,
  roughWidth,
  timelineFromData,
  timelineTip,
  TIMELINE_OPTIONS,
  timeTicks,
  type TimelineLayout,
} from '../src/chat/blocks/timelineCard'
import { loadData } from '../src/data/load'

const iso = (text: string) => new Date(parseWhen(text)!.at).toISOString().slice(0, 16)
const one = (line: string) => parseTimeline(line).items[0]!

const PROJECT = `Design | 2026-01-05 | 2026-02-13 | Mockups and review
Build | 2026-02-09 | 2026-05-29
Beta | 2026-04-20 | 2026-05-15
Security review | 2026-05-04 | 2026-05-08
Launch | 2026-06-02 | | Public announcement
Retrospective | 2026-06-16`

describe('dates', () => {
  test('each way of writing one, held as UTC', () => {
    expect(['1969', 'Q3 2026', '2026-Q3', '2026-03', 'March 2026', '2026/03/05', '5 Mar 2026', 'Sept 5, 2026', '2026-03-05T14:30', '2026-03-05 14:30+02:00'].map(iso)).toEqual([
      '1969-01-01T00:00', '2026-07-01T00:00', '2026-07-01T00:00', '2026-03-01T00:00', '2026-03-01T00:00', '2026-03-05T00:00', '2026-03-05T00:00', '2026-09-05T00:00', '2026-03-05T14:30', '2026-03-05T12:30',
    ])
    expect(parseWhen('9:05')).toMatchObject({ clock: true, at: 9 * 3_600_000 + 5 * 60_000 })
    expect(['31 Feb 2026', '2026-13', '25:00', '03/04/2026', 'Mar 5', 'soon', ''].map(parseWhen)).toEqual([null, null, null, null, null, null, null])
  })

  test('said back as written, sharing what both ends have', () => {
    expect(['1969', 'Q2 2026', '2026-03', '2026-03-05', '2026-03-05 09:00', '14:30'].map((s) => formatWhen(parseWhen(s)!))).toEqual(['1969', 'Q2 2026', 'Mar 2026', '5 Mar 2026', '5 Mar 2026, 09:00', '14:30'])
    expect(formatRange(one('a | 2026-03-02 | 2026-03-06'))).toBe('2 – 6 Mar 2026')
    expect(formatRange(one('a | 2026-03-02 | 2026-04-06'))).toBe('2 Mar – 6 Apr 2026')
    expect(formatRange(one('a | 2026-03 | 2026-05'))).toBe('Mar – May 2026')
    expect(formatRange(one('a | 2025 | 2027'))).toBe('2025 – 2027')
    expect(formatRange(one('a | 2026-03-02 09:00 | 2026-03-02 10:30'))).toBe('2 Mar 2026, 09:00 – 10:30')
  })

  test('an end day, month or year is part of the span; a time is a moment', () => {
    expect(lasting(one('a | 2026-03-02 | 2026-03-06'))).toBe('5 days')
    expect(lasting(one('a | 2026-03 | 2026-03'))).toBe('1 month')
    expect(lasting(one('a | 2020 | 2022'))).toBe('3 years')
    expect(lasting(one('a | 09:00 | 10:30'))).toBe('1 h 30 min')
    expect(one('a | 09:00 | 09:00').end).toBeNull()
  })
})

describe('the typed lines', () => {
  test('in time order, with notes that may hold a bar', () => {
    const { items, clock } = parseTimeline('Later | 2027\n\nFirst | 2026 | - | a | b')
    expect([items.map((i) => i.name), items[0]!.note, items[0]!.end, clock]).toEqual([['First', 'Later'], 'a | b', null, false])
  })

  test('mistakes are said plainly, with their line', () => {
    expect(() => parseTimeline('')).toThrow('nothing on the timeline')
    expect(() => parseTimeline('just words')).toThrow('Line 1')
    expect(() => parseTimeline('a | 2026\nb | someday')).toThrow('Line 2: "someday" isn\'t a date')
    expect(() => parseTimeline('a | 3/4/2026')).toThrow('two ways')
    expect(() => parseTimeline('a | 2026 | kickoff')).toThrow('leave the end empty')
    expect(() => parseTimeline('a | 2026 | 2025')).toThrow('ends before')
    expect(() => parseTimeline('a | 09:00\nb | 2026')).toThrow('give every time its date')
    expect(() => parseTimeline('a | 2026 | 09:00')).toThrow('both')
    expect(() => parseTimeline(Array.from({ length: 2001 }, (_, i) => `i${i} | 2026`).join('\n'))).toThrow('at most 2000')
  })
})

describe('from data', () => {
  const load = async (source: string) => {
    const fence = parseFence(source, TIMELINE_OPTIONS)
    return timelineFromData({ ...(await loadData(fence.query, null)), options: fence.options })
  }

  test('columns by name, or the first dates and text', async () => {
    expect(isDataTimeline('rows:\na,b')).toBe(true)
    expect(isDataTimeline('from: x.csv')).toBe(true)
    expect(isDataTimeline('from: the start | 2026')).toBe(false)
    const named = await load('rows:\nname,start,end,note\nBuild,2026-02,2026-05,core\nLaunch,2026-06,,')
    expect(named.items.map((i) => [i.name, formatRange(i), i.note])).toEqual([['Build', 'Feb – May 2026', 'core'], ['Launch', 'Jun 2026', '']])
    const guessed = await load('rows:\ntask,opened,closed\nFix,2026-03-01,2026-03-04\nWait,,2026-03-05')
    expect([guessed.items.map((i) => i.name), guessed.notes]).toEqual([['Fix'], ['1 row without a name or start left out']])
    expect(guessed.items[0]!.end).not.toBeNull()
  })

  test('picked columns, steps, and years as numbers', async () => {
    const found = await load('name: what\nstart: year\nnote: who\nwhere: year > 1960\nrows:\nwhat,year,who\nOld,1950,a\nMoon,1969,Apollo 11')
    expect(found.items.map((i) => [i.name, formatWhen(i.start), i.note])).toEqual([['Moon', '1969', 'Apollo 11']])
    expect(load('start: nope\nrows:\nname,when\na,2026')).rejects.toThrow('no column `nope`')
    expect(load('rows:\nname,when\na,later')).rejects.toThrow('Say which column has the dates')
  })
})

describe('ticks', () => {
  const marks = (a: string, b: string, width: number, finest?: number) => timeTicks(parseWhen(a)!.at, parseWhen(b)!.at, width, { finest })

  test('the unit follows the room', () => {
    expect(marks('2026-01-01', '2026-06-30', 600).map((t) => t.label)).toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'])
    expect(marks('1900', '2000', 500).map((t) => t.label)).toEqual(['1900', '1920', '1940', '1960', '1980', '2000'])
    expect(marks('2026-03-02', '2026-03-30', 500).map((t) => t.label)).toEqual(['2 Mar', '9 Mar', '16 Mar', '23 Mar', '30 Mar'])
    expect(marks('09:00', '12:00', 300).map((t) => t.label)).toEqual(['09:00', '10:00', '11:00', '12:00'])
  })

  test('dates by the day are never marked by the hour', () => {
    expect(marks('2026-03-02', '2026-03-04', 900, 86_400_000).map((t) => t.label)).toEqual(['2 Mar', '3 Mar', '4 Mar'])
  })
})

describe('layout', () => {
  /** No two things in a lane touch, and nothing is outside the card. */
  const clean = ({ placed }: TimelineLayout, width: number) => {
    for (const a of placed) {
      expect(a.left).toBeGreaterThanOrEqual(0)
      expect(a.right).toBeLessThanOrEqual(width)
      for (const b of placed) if (a !== b && a.lane === b.lane) expect(a.right <= b.left || b.right <= a.left).toBe(true)
    }
  }
  const texts = (list: { x: number; text: string }[], from: (x: number, w: number) => number, width: number) => {
    let end = 0
    for (const t of list) {
      const w = roughWidth(t.text)
      expect(from(t.x, w)).toBeGreaterThanOrEqual(end - 0.01)
      end = from(t.x, w) + w
    }
    expect(end).toBeLessThanOrEqual(width + 0.01)
  }

  test('lanes and axis names never collide or leave the card', () => {
    for (const width of [420, 520, 700, 1000]) {
      const layout = layoutTimeline(parseTimeline(PROJECT), width)!
      expect(layout.placed).toHaveLength(6)
      clean(layout, width)
      texts(layout.ticks, (x, w) => x - w / 2, width)
      texts(layout.context, (x) => x, width)
      expect(layout.context.map((c) => c.text)).toContain('2026')
    }
  })

  test('a name goes inside a long bar, else beside it, to the left at the right edge', () => {
    const layout = layoutTimeline(parseTimeline('Everything | 2020 | 2029\nAn early moment | 2020\nA late moment | 2029'), 600)!
    expect(layout.placed.map((p) => p.label.side)).toEqual(['inside', 'right', 'left'])
    clean(layout, 600)
  })

  test('many at once stack, one alone still has an axis', () => {
    const same = layoutTimeline(parseTimeline(Array.from({ length: 5 }, (_, i) => `Item ${i} | 2026-03-05`).join('\n')), 500)!
    expect(same.lanes).toBe(5)
    const alone = layoutTimeline(parseTimeline('Only | 2026-03-05'), 500)!
    expect(alone.ticks.length).toBeGreaterThan(1)
  })

  test('a name with nowhere to go makes it a list', () => {
    expect(layoutTimeline(parseTimeline(`${'very long name '.repeat(8)}| 2026-03-05\nb | 2026-04-05`), 450)).toBeNull()
  })

  test('the year is said again where it changes', () => {
    const layout = layoutTimeline(parseTimeline('a | 2025-11-01\nb | 2026-03-01'), 700)!
    expect(layout.context.map((c) => c.text)).toEqual(['2025', '2026'])
  })
})

describe('hover', () => {
  test('the name, then labelled values; a long note is split so it is not cut', () => {
    expect(timelineTip(one('Build | 2026-02 | 2026-05 | core'))).toEqual({
      title: 'Build',
      rows: [{ label: 'From', value: 'Feb 2026' }, { label: 'To', value: 'May 2026' }, { label: 'Lasts', value: '4 months' }, { label: 'Note', value: 'core' }],
    })
    const note = 'Everything that was agreed at the review, including the two late changes to the export.'
    const rows = timelineTip(one(`a | 2026 | | ${note}`)).rows.slice(2)
    expect(rows.every((r) => r.label.length <= 44 && r.value === undefined)).toBe(true)
    expect(rows.map((r) => r.label).join(' ')).toBe(note)
  })
})
