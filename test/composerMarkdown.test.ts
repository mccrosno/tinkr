import { describe, expect, test } from 'bun:test'
import { continueList, markdownSpans } from '../src/chat/composerMarkdown'

/** The spans as 'kind:wrapped text', so a test reads like the message. */
const found = (text: string) => markdownSpans(text).map((s) => `${s.kind}:${text.slice(s.from + s.open, s.to - s.close)}`)

describe('markdownSpans', () => {
  test('bold, italic, strike and code are found with their marks', () => {
    expect(found('**hello** *hello* ~test~ ~~gone~~ `x`')).toEqual(['bold:hello', 'italic:hello', 'strike:test', 'strike:gone', 'code:x'])
    expect(found('a _b_ c')).toEqual(['italic:b'])
  })

  test('the marks are the characters at each end', () => {
    const [s] = markdownSpans('a **b** c')
    expect(s).toMatchObject({ kind: 'bold', from: 2, to: 7, open: 2, close: 2 })
  })

  test('the three in a row from the message box, with spaces in them', () => {
    expect(found('**Testing bold** *Testing italics* ***Testing both***')).toEqual(['bold:Testing bold', 'italic:Testing italics', 'bold:*Testing both*', 'italic:Testing both'])
  })

  test('italic inside bold', () => {
    expect(found('**a *b* c**')).toEqual(['bold:a *b* c', 'italic:b'])
  })

  test('maths, snake_case and a lone mark are not marks', () => {
    expect(found('2 * 3 * 4')).toEqual([])
    expect(found('a snake_case_name')).toEqual([])
    expect(found('half **open')).toEqual([])
  })

  test('nothing inside code counts', () => {
    expect(found('use `x*y*z` now')).toEqual(['code:x*y*z'])
  })

  test('headings, quotes, list items and fences', () => {
    expect(found('# Title\n> said *this*\n- one **two**\n1. three')).toEqual(['heading:Title', 'quote:said *this*', 'italic:this', 'list:', 'bold:two', 'list:'])
    expect(found('```\n*x*\n```')).toEqual(['fence:', 'codeblock:*x*', 'fence:'])
  })

  test('later lines have their own offsets', () => {
    const text = 'first\nsecond *x*'
    const [s] = markdownSpans(text)
    expect(text.slice(s!.from, s!.to)).toBe('*x*')
  })
})

describe('continueList', () => {
  test('numbers count on', () => {
    expect(continueList('1. one', 6)).toEqual({ text: '1. one\n2. ', caret: 10 })
    expect(continueList('9. nine', 7)).toEqual({ text: '9. nine\n10. ', caret: 12 })
  })

  test('bullets and indents carry on; tasks restart unchecked', () => {
    expect(continueList('- a', 3)).toEqual({ text: '- a\n- ', caret: 6 })
    expect(continueList('  * a', 5)).toEqual({ text: '  * a\n  * ', caret: 10 })
    expect(continueList('- [x] done', 10)).toEqual({ text: '- [x] done\n- [ ] ', caret: 17 })
  })

  test('an empty item ends the list', () => {
    expect(continueList('- a\n- ', 6)).toEqual({ text: '- a\n', caret: 4 })
    expect(continueList('1. a\n2. ', 8)).toEqual({ text: '1. a\n', caret: 5 })
  })

  test('splitting an item in the middle moves the rest to the new item', () => {
    expect(continueList('1. onetwo', 6)).toEqual({ text: '1. one\n2. two', caret: 10 })
  })

  test('not a list, or the caret is in the marker: the key does its usual thing', () => {
    expect(continueList('hello', 5)).toBeNull()
    expect(continueList('1. a', 1)).toBeNull()
    expect(continueList('-no space', 9)).toBeNull()
  })

  test('works on a later line', () => {
    expect(continueList('x\n- a', 5)).toEqual({ text: 'x\n- a\n- ', caret: 8 })
  })
})
