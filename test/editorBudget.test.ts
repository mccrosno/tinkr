import { describe, expect, test } from 'bun:test'
import { EditorState } from '@codemirror/state'
import { BUDGET, FAR_OVER, reset, STRIKES, timed, type Timed } from '../src/editor/budget'
import { cleanLabel, foldLabeler, prepareFold } from '../src/editor/foldLabels'

const thing = (): Timed & { said: string[] } => {
  const said: string[] = []
  return { strikes: 0, off: false, what: 'decorator "t"', report: (m) => said.push(m), said }
}
/** A clock that moves by the given amounts, one per reading (two readings a call). */
const clock = (...steps: number[]) => {
  let t = 0
  let reading = 0
  return () => {
    const n = reading++
    if (n % 2 === 1) t += steps[(n - 1) / 2] ?? 0
    return t
  }
}

describe('time budget', () => {
  test('quick calls never count against it', () => {
    const t = thing()
    for (let i = 0; i < 10; i++) timed(t, 40, () => 1, 0, clock(5))
    expect(t.off).toBe(false)
    expect(t.strikes).toBe(0)
  })

  test('slow calls in a row turn it off, once, and say so', () => {
    const t = thing()
    const now = clock(50, 50, 50)
    for (let i = 0; i < STRIKES; i++) timed(t, 40, () => 1, 0, now)
    expect(t.off).toBe(true)
    expect(t.said.length).toBe(1)
    expect(t.said[0]).toContain('decorator "t"')
    expect(t.said[0]).toContain(`${STRIKES} times in a row`)
  })

  test('a quick call in between starts the count again', () => {
    const t = thing()
    const now = clock(50, 50, 5, 50, 50)
    for (let i = 0; i < 5; i++) timed(t, 40, () => 1, 0, now)
    expect(t.off).toBe(false)
  })

  test('one call far over the budget turns it off at once', () => {
    const t = thing()
    timed(t, 40, () => 1, 0, clock(40 * FAR_OVER + 1))
    expect(t.off).toBe(true)
    expect(t.said[0]).toContain('once')
  })

  test('once off it is not run, and refreshing turns it on', () => {
    const t = thing()
    t.off = true
    let ran = false
    expect(timed(t, 40, () => ((ran = true), 1), 7)).toBe(7)
    expect(ran).toBe(false)
    reset(t)
    expect(timed(t, 40, () => 1, 7)).toBe(1)
  })

  test('the budgets are what the docs say', () => {
    expect(BUDGET).toEqual({ viewport: 40, document: 150, fold: 20 })
  })
})

describe('fold labels', () => {
  test('text or an object is cleaned: one line, at most 80 characters', () => {
    expect(cleanLabel('3 imports')).toEqual({ text: '3 imports' })
    expect(cleanLabel({ text: '  a\n   b ', title: 'Open', className: 'x' })).toEqual({ text: 'a b', title: 'Open', className: 'x' })
    expect(cleanLabel('x'.repeat(200))?.text.length).toBe(80)
    expect(cleanLabel('   ')).toBeNull()
    expect(cleanLabel(42)).toBeNull()
    expect(cleanLabel({ nope: 1 })).toBeNull()
  })

  test('prepareFold counts the hidden lines and asks the plugin', () => {
    const doc = 'import {\n  a,\n  b,\n} from "x"\nrest'
    const withLabel = EditorState.create({ doc, extensions: [foldLabeler.of((_s, _r, lines) => ({ text: `${lines} hidden` }))] })
    expect(prepareFold(withLabel, { from: 8, to: 25 })).toEqual({ lines: 3, label: { text: '3 hidden' } })
    expect(prepareFold(EditorState.create({ doc }), { from: 8, to: 25 })).toEqual({ lines: 3, label: null })
  })

  test('a labeler that throws leaves the editor\'s own label', () => {
    const state = EditorState.create({
      doc: 'a\nb',
      extensions: [
        foldLabeler.of(() => {
          throw new Error('boom')
        }),
      ],
    })
    expect(prepareFold(state, { from: 1, to: 3 })).toEqual({ lines: 1, label: null })
  })
})
