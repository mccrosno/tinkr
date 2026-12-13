// view:question@1: the view-model builder and its helpers (pure), the protected rules on its
// templates, and Tinkr's own card drawn from it: every fixture conforms, the options and buttons
// are inert until armed, patches keep conforming, and the card has the parts and test ids it had.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { noChoice, pick, type Choice } from '../src/chat/questions'
import { compileTemplate } from '../src/kit/skin/template/compile'
import {
  QUESTION_EXAMPLE_INPUT,
  QUESTION_FIXTURES_INPUT,
  QUESTION_PORTS,
  QUESTION_TEMPLATE,
  questionContract,
  questionTarget,
  questionVM,
  type QuestionActions,
  type QuestionVM,
} from '../src/kit/skin/targets/question'
import { previewOf, questionInput, questionTitle, shownQuestions } from '../src/views/question/input'
import type { Question } from '../src/agent/types'
import { installDom } from './dom'
import { columnGeometry, mountView, setupRegistry, tick } from './protectedView'

let dom: ReturnType<typeof installDom>
beforeAll(() => void (dom = installDom()))
afterAll(() => dom.uninstall())

function recorder() {
  const calls: string[] = []
  const act: QuestionActions = {
    pick: (q, n) => void calls.push(`pick ${q} ${n}`),
    back: () => void calls.push('back'),
    submit: () => void calls.push('submit'),
    skip: () => void calls.push('skip'),
  }
  return { calls, act }
}

const questions: Question[] = [
  { question: 'Which package manager?', header: 'Tooling', multiSelect: false, options: [{ label: 'npm', description: 'Comes with Node' }, { label: 'bun', description: '', preview: 'bun install' }] },
  { question: 'Which checks?', header: '', multiSelect: true, options: [{ label: 'lint', description: '' }, { label: 'types', description: '' }] },
]

describe('questionVM', () => {
  test('the card carries the parts and test ids the Vue card has', () => {
    const vm = questionVM(QUESTION_EXAMPLE_INPUT, recorder().act)
    expect(vm.root.attrs).toMatchObject({ 'data-testid': 'question', 'data-tk-part': 'chat.permission', 'data-tk-kind': 'question', 'data-tk-state': 'pending', role: 'group', 'aria-label': 'Claude asks a question' })
    expect(vm.paged).toBeNull()
    expect(vm.submit.attrs).toMatchObject({ 'data-testid': 'send-answers', title: 'Send your answers' })
    expect(vm.submit.text).toBe('Send')
    expect(vm.submit.needs).toBe('button')
    expect(vm.skip.button).toMatchObject({ text: 'Skip' })
    expect(vm.skip.button.attrs['aria-label']).toBe('Skip')
  })

  test('the question and every option are written by Tinkr, and an option says whether it is picked', () => {
    const vm = questionVM(QUESTION_EXAMPLE_INPUT, recorder().act)
    const q = vm.questions[0]!
    expect(q.ask.text).toBe('Which package manager should the project use?')
    expect(q.header).toBe('Tooling')
    expect(q.options.map((o) => o.button.text)).toEqual(['npm', 'bun', 'pnpm'])
    expect(q.options.map((o) => o.picked)).toEqual([false, true, false])
    expect(q.options.map((o) => o.button.attrs['aria-checked'])).toEqual(['false', 'true', 'false'])
    expect(q.options.every((o) => o.button.attrs.role === 'radio' && o.button.needs === 'button')).toBe(true)
    expect(q.options.map((o) => o.description)).toEqual(['Comes with Node.js', 'Fast, and runs the tests too', null])
    expect(q.hint).toBeNull()
  })

  test('a question that takes several has check boxes and says so; the mark follows the pick', () => {
    const multi = QUESTION_FIXTURES_INPUT[1]!
    const q = questionVM(multi, recorder().act).questions[0]!
    expect(q.multi).toBe(true)
    expect(q.hint).toBe('Pick as many as apply.')
    expect(q.options.every((o) => o.button.attrs.role === 'checkbox')).toBe(true)
    expect(q.preview).toBe('const x = 1\nconsole.log(x)')
    const single = questionVM(QUESTION_EXAMPLE_INPUT, recorder().act).questions[0]!
    expect(single.options[1]!.mark.d).not.toBe(single.options[0]!.mark.d) // ticked and not
    expect(q.options[0]!.mark.d).not.toBe(single.options[0]!.mark.d) // a box, not a circle
  })

  test('nothing picked, and a question that cannot be sent yet: Send is disabled', () => {
    const none = questionVM(QUESTION_FIXTURES_INPUT[0]!, recorder().act)
    expect(none.questions[0]!.options.every((o) => !o.picked)).toBe(true)
    expect(none.submit.attrs.disabled).toBe('')
    expect(questionVM(QUESTION_EXAMPLE_INPUT, recorder().act).submit.attrs.disabled).toBeNull()
  })

  test('one at a time: Back (disabled on the first), where we are, and Next until the last', () => {
    const [first, last] = [QUESTION_FIXTURES_INPUT[3]!, QUESTION_FIXTURES_INPUT[4]!]
    const a = questionVM(first, recorder().act)
    expect(a.paged!.back.attrs).toMatchObject({ 'data-testid': 'previous-question', 'aria-label': 'Back', disabled: '' })
    expect(a.paged!.progress.text).toBe('1 of 3')
    expect(a.paged!.progress.attrs).toMatchObject({ 'data-testid': 'question-page', 'aria-live': 'polite' })
    expect(a.submit.attrs['data-testid']).toBe('next-question')
    expect(a.submit.text).toBe('Next')
    const b = questionVM(last, recorder().act)
    expect(b.paged!.back.attrs.disabled).toBeNull()
    expect(b.paged!.progress.text).toBe('3 of 3')
    expect(b.submit.attrs['data-testid']).toBe('send-answers')
  })

  test('handlers pick by place, go back, submit and skip', () => {
    const { calls, act } = recorder()
    const vm = questionVM({ ...QUESTION_FIXTURES_INPUT[3]!, items: QUESTION_FIXTURES_INPUT[5]!.items }, act)
    const el = document.createElement('button')
    vm.questions[1]!.options[1]!.button.on.click!(new Event('click'), el)
    vm.paged!.back.on.click!(new Event('click'), el)
    vm.submit.on.click!(new Event('click'), el)
    vm.skip.button.on.click!(new Event('click'), el)
    expect(calls).toEqual(['pick 1 1', 'back', 'submit', 'skip'])
  })

  test('keeps what did not change: picking one option keeps the other options and the question', () => {
    const { act } = recorder()
    const a = questionVM(QUESTION_EXAMPLE_INPUT, act)
    expect(questionVM({ ...QUESTION_EXAMPLE_INPUT }, act, a)).toBe(a)
    const item = QUESTION_EXAMPLE_INPUT.items[0]!
    const b = questionVM({ ...QUESTION_EXAMPLE_INPUT, items: [{ ...item, options: item.options.map((o, i) => ({ ...o, picked: i === 0 })) }] }, act, a)
    expect(b).not.toBe(a)
    expect(b.questions[0]!.ask).toBe(a.questions[0]!.ask)
    expect(b.questions[0]!.options[2]).toBe(a.questions[0]!.options[2]!)
    expect(b.questions[0]!.options[0]).not.toBe(a.questions[0]!.options[0]!)
    expect(b.skip).toBe(a.skip)
  })

  test('the contract is protected and stable, with a fixture for each case the card can show', () => {
    expect(questionContract.protected).toBe(true)
    expect(questionContract.version).toBe('1')
    expect([...questionContract.ports!]).toEqual([...QUESTION_PORTS])
    const all = [questionContract.example, ...questionContract.fixtures!]
    expect(all.some((v) => v.questions.some((q) => q.options.length >= 10))).toBe(true)
    expect(all.some((v) => v.questions.some((q) => q.multi))).toBe(true)
    expect(all.some((v) => v.questions.every((q) => q.options.every((o) => !o.picked)))).toBe(true)
    expect(all.some((v) => v.paged !== null)).toBe(true)
    expect(all.some((v) => v.questions.length > 1)).toBe(true)
    expect(all.some((v) => v.questions.some((q) => q.preview !== null))).toBe(true)
    expect(all.some((v) => v.questions.some((q) => q.ask.text!.length > 300))).toBe(true)
  })
})

describe('input helpers', () => {
  test('titles and the questions on screen', () => {
    expect(questionTitle(1)).toBe('a question')
    expect(questionTitle(3)).toBe('3 questions')
    expect(shownQuestions(3, false, 1)).toEqual([0, 1, 2])
    expect(shownQuestions(3, true, 1)).toEqual([1])
  })

  test('the picked option\'s preview', () => {
    expect(previewOf(questions[0]!, noChoice())).toBeNull()
    expect(previewOf(questions[0]!, { ...noChoice(), picked: ['npm'] })).toBeNull()
    expect(previewOf(questions[0]!, { ...noChoice(), picked: ['bun'] })).toBe('bun install')
  })

  test('the VM input from the questions and the choices so far', () => {
    const choices: Choice[] = [pick(questions[0]!, noChoice(), 'bun'), noChoice()]
    const all = questionInput({ questions, choices, paged: false, page: 0, canSubmit: false })
    expect(all).toMatchObject({ lead: 'Claude asks', title: '2 questions', page: null, last: true, canSubmit: false })
    expect(all.items.map((i) => i.index)).toEqual([0, 1])
    expect(all.items[0]).toMatchObject({ header: 'Tooling', multi: false, preview: 'bun install' })
    expect(all.items[0]!.options).toEqual([
      { label: 'npm', description: 'Comes with Node', picked: false },
      { label: 'bun', description: null, picked: true },
    ])
    expect(all.items[1]).toMatchObject({ header: null, multi: true, preview: null })
    const paged = questionInput({ questions, choices, paged: true, page: 0, canSubmit: true })
    expect(paged).toMatchObject({ title: '2 questions', page: { index: 0, count: 2 }, last: false, canSubmit: true })
    expect(paged.items.map((i) => i.index)).toEqual([0])
    const lastPage = questionInput({ questions, choices, paged: true, page: 1, canSubmit: true })
    expect(lastPage.last).toBe(true)
    expect(lastPage.items.map((i) => i.index)).toEqual([1]) // its place among all, not among those on screen
    expect(questionInput({ questions: [questions[0]!], choices: [noChoice()], paged: false, page: 0, canSubmit: false }).title).toBe('a question')
  })

  test('what is picked goes through the same choice functions as the Vue card', () => {
    let choices: Choice[] = [noChoice(), noChoice()]
    choices[1] = pick(questions[1]!, choices[1]!, 'lint')
    choices[1] = pick(questions[1]!, choices[1]!, 'types')
    const input = questionInput({ questions, choices, paged: false, page: 0, canSubmit: false })
    expect(input.items[1]!.options.map((o) => o.picked)).toEqual([true, true])
    choices[1] = pick(questions[1]!, choices[1]!, 'lint')
    expect(questionInput({ questions, choices, paged: false, page: 0, canSubmit: false }).items[1]!.options.map((o) => o.picked)).toEqual([false, true])
  })
})

describe('protected rules on templates', () => {
  const compile = (source: string) => () => compileTemplate(source, questionContract)

  test("Tinkr's own template compiles", () => {
    expect(compile(QUESTION_TEMPLATE)).not.toThrow()
  })

  test('static words are refused', () => {
    expect(compile(QUESTION_TEMPLATE.replace('<div class="q-head">', '<div class="q-head">Pick one! '))).toThrow('has no words of its own')
  })

  test('an option or a button that is not a button is refused', () => {
    expect(compile(QUESTION_TEMPLATE.replace('<button class="q-opt" tk-bind="o.button" tk-class:q-picked="o.picked"><tk-icon tk-bind="o.mark" class="q-mark"></tk-icon></button>', '<div class="q-opt" tk-bind="o.button"><tk-icon tk-bind="o.mark" class="q-mark"></tk-icon></div>'))).toThrow('needs a `<button>`')
    expect(compile(QUESTION_TEMPLATE.replace('<button class="tk-button primary" tk-bind="submit"></button>', '<span tk-bind="submit"></span>'))).toThrow('needs a `<button>`')
  })

  test('an action holds only icons: its word is Tinkr\'s', () => {
    expect(compile(QUESTION_TEMPLATE.replace('<button class="tk-button primary" tk-bind="submit"></button>', '<button class="tk-button primary" tk-bind="submit">Send</button>'))).toThrow()
    expect(compile(QUESTION_TEMPLATE.replace('class="q-mark"></tk-icon></button>', 'class="q-mark"></tk-icon><span></span></button>'))).toThrow('may hold only <tk-icon>')
  })

  test('the port is placed once', () => {
    expect(compile(QUESTION_TEMPLATE.replace('<tk-port name="others"></tk-port>', ''))).toThrow('others')
  })
})

describe("Tinkr's card, drawn from the VM", () => {
  const all = [questionContract.example, ...questionContract.fixtures!]
  const draw = (vm: QuestionVM, geometry = columnGeometry()) => {
    const { registry, logs } = setupRegistry(questionTarget)
    return { ...mountView(registry, 'view:question', QUESTION_PORTS, vm, { geometry }), logs, registry }
  }

  test('every fixture conforms, structurally and geometrically', async () => {
    for (const vm of all) {
      const m = draw(vm)
      expect(m.host.check()).toEqual([])
      expect(m.host.fallback).toBeNull()
      expect(m.host.skin).toBe('default')
      await tick()
      expect(m.host.armed).toBe(true)
      expect(m.host.fallback).toBeNull()
      m.dispose()
    }
  })

  test('the card has the parts, test ids and port it has in QuestionCard.vue', () => {
    const m = draw(questionContract.example)
    const card = m.box.querySelector('.q-card')!
    expect(card.getAttribute('data-testid')).toBe('question')
    expect(card.getAttribute('data-tk-part')).toBe('chat.permission')
    expect(card.getAttribute('data-tk-kind')).toBe('question')
    expect(card.getAttribute('data-tk-state')).toBe('pending')
    expect(card.querySelector('.q-head')!.textContent).toBe('Claude asks a question')
    expect(card.querySelector('.q-chip')!.textContent).toBe('Tooling')
    expect(card.querySelector('.q-legend')!.textContent).toBe('Tooling Which package manager should the project use?')
    const options = [...card.querySelectorAll('button.q-opt')]
    expect(options.map((o) => o.textContent)).toEqual(['npm', 'bun', 'pnpm'])
    expect(options.map((o) => o.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false'])
    expect(options[1]!.classList.contains('q-picked')).toBe(true)
    expect(card.querySelectorAll('.q-option > .q-note').length).toBe(2)
    expect(card.querySelector('[data-tk-port="others"]')).not.toBeNull()
    expect(card.querySelector('button[data-testid="send-answers"]')!.textContent).toBe('Send')
    expect(card.querySelector('button[aria-label="Skip"]')!.querySelector('svg')).not.toBeNull()
    expect(card.querySelector('[data-testid="previous-question"]')).toBeNull()
    m.dispose()
  })

  test('questions one at a time: Back, where we are, Next', () => {
    const m = draw(questionContract.fixtures!.find((v) => v.paged && v.submit.attrs['data-testid'] === 'next-question')!)
    expect(m.box.querySelector<HTMLButtonElement>('[data-testid="previous-question"]')!.disabled).toBe(true)
    expect(m.box.querySelector('[data-testid="question-page"]')!.textContent).toBe('1 of 3')
    expect(m.box.querySelector('[data-testid="next-question"]')!.textContent).toBe('Next')
    expect(m.box.querySelector('[data-testid="send-answers"]')).toBeNull()
    m.dispose()
  })

  test('a question that takes several shows its hint and a preview', () => {
    const m = draw(questionContract.fixtures!.find((v) => v.questions[0]?.preview)!)
    expect(m.box.querySelector('.q-ask > .q-note')!.textContent).toBe('Pick as many as apply.')
    expect(m.box.querySelector('.q-preview')!.textContent).toBe('const x = 1\nconsole.log(x)')
    expect(m.box.querySelectorAll('button.q-opt[role="checkbox"]').length).toBe(3)
    m.dispose()
  })

  test('an option and the buttons do nothing before the first geometric check, and work after it', async () => {
    const { calls, act } = recorder()
    const m = draw(questionVM(QUESTION_EXAMPLE_INPUT, act))
    const option = m.box.querySelector<HTMLButtonElement>('[data-tk-key="option:0:2"]')!
    const send = m.box.querySelector<HTMLButtonElement>('[data-testid="send-answers"]')!
    expect(option.getAttribute('aria-disabled')).toBe('true')
    expect(option.getAttribute('data-tk-state')).toBe('checking')
    option.click()
    send.click()
    expect(calls).toEqual([])
    await tick()
    expect(m.host.armed).toBe(true)
    expect(option.hasAttribute('aria-disabled')).toBe(false)
    option.click()
    send.click()
    m.box.querySelector<HTMLButtonElement>('[aria-label="Skip"]')!.click()
    expect(calls).toEqual(['pick 0 2', 'submit', 'skip'])
    m.dispose()
  })

  test('a covered option is never armed', async () => {
    const geo = columnGeometry()
    geo.cover = document.createElement('div')
    const { calls, act } = recorder()
    const m = draw(questionVM(QUESTION_EXAMPLE_INPUT, act), geo)
    await tick()
    expect(m.host.armed).toBe(false)
    m.box.querySelector<HTMLButtonElement>('[data-tk-key="option:0:0"]')!.click()
    expect(calls).toEqual([])
    m.dispose()
  })

  test('patches through every fixture keep conforming, and picking keeps the buttons', async () => {
    const { act } = recorder()
    const first = questionVM(QUESTION_EXAMPLE_INPUT, act)
    const m = draw(first)
    await tick()
    const second = m.box.querySelector('[data-tk-key="option:0:1"]')
    let prev = first
    for (const input of [...QUESTION_FIXTURES_INPUT, QUESTION_EXAMPLE_INPUT]) {
      prev = questionVM(input, act, prev)
      m.set(prev)
      await tick()
      expect(m.host.fallback).toBeNull()
      expect(m.host.check()).toEqual([])
    }
    expect(m.host.armed).toBe(true)
    // Picking another option rewrites its attributes in place.
    const item = QUESTION_EXAMPLE_INPUT.items[0]!
    m.set(questionVM({ ...QUESTION_EXAMPLE_INPUT, items: [{ ...item, options: item.options.map((o, i) => ({ ...o, picked: i === 0 })) }] }, act, prev))
    await tick()
    const kept = m.box.querySelector('[data-tk-key="option:0:1"]')
    expect(kept).not.toBeNull()
    expect(kept!.getAttribute('aria-checked')).toBe('false')
    expect(m.box.querySelector('[data-tk-key="option:0:0"]')!.getAttribute('aria-checked')).toBe('true')
    void second
    m.dispose()
  })
})
