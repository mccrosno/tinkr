// Plugin completions in the message box: finding the trigger word and applying a pick.

import { afterEach, describe, expect, test } from 'bun:test'
import { applyCompletion, completionsFor, registerCompletion, typingAt } from '../src/chat/completions'
import type { ChatContext } from '../src/plugins/api'

const chat = { projectId: 'p1' } as unknown as ChatContext
let undo: (() => void)[] = []
afterEach(() => { undo.forEach((u) => u()); undo = [] })
const add = (trigger: string, extra = {}) => {
  undo.push(registerCompletion('t', { trigger, suggest: (q) => [{ label: `${q}-one`, detail: 'd' }, { label: 'two', insert: '#two' }], ...extra }))
}

describe('completions', () => {
  test('nothing registered, nothing typed', () => {
    expect(typingAt('#fi', 3)).toBeNull()
  })
  test('finds the word after the trigger at the start of a word', () => {
    add('#')
    expect(typingAt('see #fi', 7)).toEqual({ start: 4, end: 7, trigger: '#', query: 'fi' })
    expect(typingAt('a#fi', 4)).toBeNull() // not the start of a word
    expect(typingAt('#fi done', 8)).toBeNull() // the caret left the word
  })
  test('asks the plugin, shapes the items and respects when()', () => {
    add('#')
    const t = typingAt('#x', 2)!
    expect(completionsFor(t, chat)).toEqual([{ label: 'x-one', detail: 'd', insert: 'x-one' }, { label: 'two', detail: undefined, insert: '#two' }])
    add('%', { when: () => false })
    expect(completionsFor({ ...t, trigger: '%' }, chat)).toEqual([])
  })
  test('a plugin that throws or returns junk offers nothing', () => {
    add('#', { suggest: () => { throw new Error('x') } })
    expect(completionsFor(typingAt('#a', 2)!, chat)).toEqual([])
    add('!', { suggest: () => 'junk' })
    expect(completionsFor({ start: 0, end: 2, trigger: '!', query: 'a' }, chat)).toEqual([])
  })
  test('refuses reserved or odd triggers', () => {
    for (const bad of ['/', '@', '', 'ab', ' ']) expect(() => registerCompletion('t', { trigger: bad, suggest: () => [] })).toThrow()
  })
  test('applying replaces the word', () => {
    expect(applyCompletion('see #fi now', { start: 4, end: 7, trigger: '#', query: 'fi' }, '#Fire')).toEqual({ text: 'see #Fire now', caret: 10 })
    expect(applyCompletion('#f', { start: 0, end: 2, trigger: '#', query: 'f' }, 'Fire').text).toBe('Fire ')
  })
  test('disposing removes it', () => {
    add('#')
    undo.pop()!()
    expect(typingAt('#a', 2)).toBeNull()
  })
})
