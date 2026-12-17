import { describe, expect, test } from 'bun:test'
import { cleanOverrides, mergeLaunch, parseOverride } from '../src/debug/launchConfig'

describe('launch overrides', () => {
  test('keeps objects and drops anything else or unsafe', () => {
    const bad = JSON.parse('{"__proto__": {"x": 1}, "py": {"args": ["-v"], "__proto__": {"y": 1}}, "node": 5, "empty": {}}')
    expect(cleanOverrides(bad)).toEqual({ py: { args: ['-v'] } })
    expect(cleanOverrides(null)).toEqual({})
    expect(cleanOverrides([1])).toEqual({})
  })

  test('puts the user\'s fields over the adapter\'s, joining env and letting null remove', () => {
    const base = { program: 'a.py', env: { PYTHONPATH: 'x' }, console: 'integratedTerminal' }
    expect(mergeLaunch(base, { args: ['-v'], env: { DEBUG: '1' }, console: null })).toEqual({ program: 'a.py', env: { PYTHONPATH: 'x', DEBUG: '1' }, args: ['-v'] })
    expect(mergeLaunch(base, undefined)).toBe(base)
    expect(base.env).toEqual({ PYTHONPATH: 'x' })
  })

  test('reads what is typed in the box', () => {
    expect(parseOverride('  ')).toEqual({})
    expect(parseOverride('{"args": ["a"]}')).toEqual({ args: ['a'] })
    expect(parseOverride('[1]')).toBeInstanceOf(Error)
    expect(parseOverride('{oops')).toBeInstanceOf(Error)
  })
})
