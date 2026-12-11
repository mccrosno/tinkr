import { describe, expect, test } from 'bun:test'
import { checkTourSteps, MAX_STEPS } from '../src/tour/check'
import { placeCard } from '../src/tour/place'
import { releaseToOffer } from '../src/tour/whatsNew'
import { ranBefore } from '../src/app/migrate'

const releases = [{ version: '2.6.0' }, { version: '2.2.0' }]
const offered = (current: string, seen: unknown, usedBefore = true) => releaseToOffer(releases, current, seen, usedBefore)?.version

describe('offering what is new', () => {
  test('after updating from a version that saved nothing', () => {
    expect(offered('2.6.0', undefined)).toBe('2.6.0')
  })
  test('not on a first install', () => {
    expect(offered('2.6.0', undefined, false)).toBeUndefined()
  })
  test('once: not again after it was seen', () => {
    expect(offered('2.6.0', '2.6.0')).toBeUndefined()
  })
  test('the newest one after skipping versions', () => {
    expect(offered('2.6.0', '2.1.0')).toBe('2.6.0')
  })
  test('not for a patch release with nothing of its own', () => {
    expect(offered('2.6.1', '2.6.0')).toBeUndefined()
    expect(offered('2.6.1', '2.5.0')).toBe('2.6.0')
  })
  test('never a release newer than this copy', () => {
    expect(offered('2.5.0', '2.2.0')).toBeUndefined()
  })
  test('a first install is told apart by the mark every earlier start left', () => {
    expect(ranBefore({ appValue: (_key, fallback) => fallback })).toBe(false)
    expect(ranBefore({ appValue: <T>() => true as T })).toBe(true)
  })
})

describe('placing the tour card', () => {
  const card = { width: 300, height: 200 }
  const area = { width: 1200, height: 800 }
  const covers = (at: { x: number; y: number }, box: { x: number; y: number; width: number; height: number }) =>
    at.x < box.x + box.width && box.x < at.x + card.width && at.y < box.y + box.height && box.y < at.y + card.height

  test('centered with nothing to point at', () => {
    expect(placeCard(null, card, area)).toEqual({ x: 450, y: 300 })
  })
  test('beside its target, inside the window', () => {
    for (const target of [{ x: 0, y: 40, width: 250, height: 700 }, { x: 1150, y: 4, width: 30, height: 30 }, { x: 400, y: 300, width: 400, height: 200 }]) {
      const at = placeCard(target, card, area)
      expect(covers(at, target)).toBe(false)
      expect(at.x).toBeGreaterThanOrEqual(0)
      expect(at.x + card.width).toBeLessThanOrEqual(area.width)
      expect(at.y + card.height).toBeLessThanOrEqual(area.height)
    }
  })
  test('never over a card waiting for an answer, even when it must cover the target', () => {
    const waiting = { x: 300, y: 500, width: 600, height: 250 }
    expect(covers(placeCard({ x: 0, y: 0, width: 1200, height: 800 }, card, area, [waiting]), waiting)).toBe(false)
  })
  test('a window smaller than the card keeps its top left on screen', () => {
    expect(placeCard(null, card, { width: 200, height: 100 })).toEqual({ x: 10, y: 10 })
  })
})

describe("a plugin's tour", () => {
  const guard = (_what: string, fn: () => unknown) => () => void fn()
  const step = { title: 'One', text: 'First.' }

  test('keeps what it was given', () => {
    let ran = 0
    const [made] = checkTourSteps([{ ...step, target: 'titlebar.layout', action: { label: 'Try', run: () => void ran++ } }], guard)
    expect(made).toMatchObject({ title: 'One', text: 'First.', target: 'titlebar.layout' })
    void made!.action!.run()
    expect(ran).toBe(1)
  })
  test('refuses what would draw wrongly or load from elsewhere', () => {
    for (const bad of [
      [],
      Array(MAX_STEPS + 1).fill(step),
      [{ text: 'no title' }],
      [{ ...step, target: 'no.such.part' }],
      [{ ...step, image: 'https://example.com/a.png' }],
      [{ ...step, action: { label: 'x' } }],
    ])
      expect(() => checkTourSteps(bad, guard)).toThrow()
  })
})
