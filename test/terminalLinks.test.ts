// Plugin links in terminal output: matching a line, and refusing bad patterns.

import { afterEach, describe, expect, test } from 'bun:test'
import { linksIn, registerTerminalLinks } from '../src/terminal/links'

let undo: (() => void)[] = []
afterEach(() => { undo.forEach((u) => u()); undo = [] })

describe('terminal links', () => {
  test('finds matches with their columns and runs onClick with the groups', () => {
    const seen: string[][] = []
    undo.push(registerTerminalLinks('t', { pattern: 'TKT-([0-9]+)', onClick: (_t, g) => seen.push(g) }))
    const links = linksIn('see TKT-12 and TKT-345.')
    expect(links.map((l) => [l.from, l.to, l.text])).toEqual([[4, 10, 'TKT-12'], [15, 22, 'TKT-345']])
    links[1]!.click()
    expect(seen).toEqual([['TKT-345', '345']])
  })
  test('nothing registered, nothing found', () => {
    expect(linksIn('TKT-1')).toEqual([])
  })
  test('empty matches are skipped and cannot loop forever', () => {
    undo.push(registerTerminalLinks('t', { pattern: 'x*', onClick: () => {} }))
    expect(linksIn('abxxc').map((l) => l.text)).toEqual(['xx'])
  })
  test('overlapping patterns: the earlier one keeps the text', () => {
    undo.push(registerTerminalLinks('t', { pattern: 'abc', onClick: () => {} }))
    undo.push(registerTerminalLinks('t', { pattern: 'bcd', onClick: () => {} }))
    expect(linksIn('abcd').map((l) => l.text)).toEqual(['abc'])
  })
  test('bad patterns and handlers are refused', () => {
    expect(() => registerTerminalLinks('t', { pattern: '(', onClick: () => {} })).toThrow('regular expression')
    expect(() => registerTerminalLinks('t', { pattern: '', onClick: () => {} })).toThrow()
    expect(() => registerTerminalLinks('t', { pattern: 'a'.repeat(301), onClick: () => {} })).toThrow()
    expect(() => registerTerminalLinks('t', { pattern: 'a' } as never)).toThrow('onClick')
  })
  test('disposing removes it', () => {
    registerTerminalLinks('t', { pattern: 'a', onClick: () => {} })()
    expect(linksIn('a')).toEqual([])
  })
})
