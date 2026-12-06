import { describe, expect, test } from 'bun:test'
import { composerHtml, continueList } from '../src/chat/composerMarkdown'

/** The text the layer shows, without its tags: it must be the typed text exactly. */
const plain = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/​$/, '')

describe('composerHtml', () => {
  test('bold and italic are wrapped, marks kept', () => {
    expect(composerHtml('a **b** c')).toContain('<b>b</b>')
    expect(composerHtml('a *b* c')).toContain('<i>b</i>')
    expect(composerHtml('a _b_ c')).toContain('<i>b</i>')
    expect(composerHtml('use `x*y*z`')).toContain('<code>x*y*z</code>')
  })

  test('maths and snake_case are not italic', () => {
    expect(composerHtml('2 * 3 * 4')).not.toContain('<i>')
    expect(composerHtml('a snake_case_name')).not.toContain('<i>')
  })

  test('html in the text is escaped', () => {
    expect(composerHtml('<script>')).toContain('&lt;script&gt;')
  })

  test('the layer holds exactly the typed characters', () => {
    for (const t of ['a **b** *c*', '# Title\n- one\n1. two\n> quote', '```\n*x*\n```\n', 'x <y> & z', '\n\n']) expect(plain(composerHtml(t))).toBe(t)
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
