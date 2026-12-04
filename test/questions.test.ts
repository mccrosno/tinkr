import { describe, expect, test } from 'bun:test'
import type { Question } from '../src/agent/types'
import { isAnswered, noChoice, pick, toAnswers, typeOther } from '../src/chat/questions'

const question = (text: string, multiSelect = false): Question => ({
  question: text,
  header: '',
  options: [
    { label: 'A', description: '' },
    { label: 'B', description: '' },
  ],
  multiSelect,
})

describe('answering questions', () => {
  const one = question('One?')
  const many = question('Many?', true)

  test('a one-answer question keeps either the picked option or the typed answer', () => {
    let c = pick(one, pick(one, noChoice(), 'A'), 'B')
    expect(c.picked).toEqual(['B'])
    c = typeOther(one, c, 'C')
    expect(toAnswers([one], [c])).toEqual({ 'One?': 'C' })
    c = pick(one, c, 'A') // the typed text stays in the box, but isn't the answer
    expect(c.other).toBe('C')
    expect(toAnswers([one], [c])).toEqual({ 'One?': 'A' })
  })

  test('a several-answer question joins the picks in listed order, then the typed one', () => {
    const c = typeOther(many, pick(many, pick(many, noChoice(), 'B'), 'A'), '  and C ')
    expect(toAnswers([many], [c])).toEqual({ 'Many?': 'A, B, and C' })
    expect(toAnswers([many], [pick(many, pick(many, noChoice(), 'A'), 'A')])).toBeNull() // ticked and unticked
  })

  test('a question counts as answered once it has a pick or typed text', () => {
    expect(isAnswered(one, noChoice())).toBe(false)
    expect(isAnswered(one, pick(one, noChoice(), 'A'))).toBe(true)
    expect(isAnswered(many, typeOther(many, noChoice(), '  '))).toBe(false)
    expect(isAnswered(many, typeOther(many, noChoice(), 'C'))).toBe(true)
  })

  test('nothing can be sent until every question has an answer', () => {
    const first = pick(one, noChoice(), 'A')
    expect(toAnswers([one, many], [first, noChoice()])).toBeNull()
    expect(toAnswers([one, many], [first, typeOther(many, noChoice(), '   ')])).toBeNull()
    expect(toAnswers([one, many], [first, pick(many, noChoice(), 'B')])).toEqual({ 'One?': 'A', 'Many?': 'B' })
  })
})
