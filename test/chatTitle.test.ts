import { describe, expect, test } from 'bun:test'
import { titleFromPrompt } from '../shared/chatTitle'

describe('a title made from the first prompt', () => {
  test('openers are dropped and the next word capitalized', () => {
    expect(titleFromPrompt("Okay so here's your job", 80)).toBe("Here's your job")
    expect(titleFromPrompt('hey, fix the  build\nplease', 80)).toBe('Fix the build please')
  })

  test('words that only start like an opener stay', () => {
    expect(titleFromPrompt('sort the list', 80)).toBe('sort the list')
    expect(titleFromPrompt('hello there', 80)).toBe('hello there')
    expect(titleFromPrompt('so-called fix', 80)).toBe('so-called fix')
    expect(titleFromPrompt('Hey!', 80)).toBe('Hey!')
    expect(titleFromPrompt('  ', 80)).toBe('')
  })

  test('a long one is cut between words', () => {
    expect(titleFromPrompt('rename the settings panel today', 20)).toBe('rename the settings…')
    expect(titleFromPrompt('rename the settings panel', 18)).toBe('rename the…')
    expect(titleFromPrompt('a'.repeat(30), 10)).toBe(`${'a'.repeat(9)}…`)
  })
})
