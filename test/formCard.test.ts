// The "form" block: reading its questions, the message it sends, and sending it once.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drawForm, formMessage, formValues, parseForm } from '../src/chat/blocks/formCard'
import type { BuiltInContext } from '../src/chat/blocks/nextCard'

const SOURCE = `> A few things before I set it up.
text name "Project name" "e.g. Skynet"
select db "Database" SQL Server | *SQLite
multi os "Platforms" *Windows | macOS | *Linux
slider people "People" 1 50 5
toggle ci "Set up CI?" on`

describe('parseForm', () => {
  test('every kind of question, with where each starts', () => {
    const form = parseForm(SOURCE)
    expect(form.intro).toBe('A few things before I set it up.')
    expect(form.fields.map((f) => f.kind)).toEqual(['text', 'select', 'multi', 'slider', 'toggle'])
    expect(formValues(form)).toEqual({ name: '', db: 'SQLite', os: ['Windows', 'Linux'], people: 5, ci: true })
  })

  test('saved answers are used only where they still fit', () => {
    const form = parseForm(SOURCE)
    expect(formValues(form, { name: 'Tk', db: 'Gone', os: ['macOS', 'BeOS'], people: 999, ci: false })).toEqual({ name: 'Tk', db: 'SQLite', os: ['macOS'], people: 5, ci: false })
  })

  test('mistakes are said', () => {
    expect(() => parseForm('> only an intro')).toThrow('no questions')
    expect(() => parseForm('out "x" = 1')).toThrow("isn't a text, select, multi")
    expect(() => parseForm('text a "A"\ntoggle a "B"')).toThrow('twice')
    expect(() => parseForm('text a ""')).toThrow('no label')
    expect(() => parseForm('multi a "A" X | X')).toThrow('same option twice')
    expect(() => parseForm('slider a "A" 5 1 2')).toThrow('maximum')
    expect(() => parseForm(Array.from({ length: 13 }, (_, i) => `text t${i} "T"`).join('\n'))).toThrow('at most 12')
  })
})

describe('formMessage', () => {
  test('a line for each answer', () => {
    const form = parseForm(SOURCE)
    expect(formMessage(form, { ...formValues(form), name: '  Tk  ' })).toBe('Project name: Tk\nDatabase: SQLite\nPlatforms: Windows, Linux\nPeople: 5\nSet up CI? yes')
  })

  test('empty text is left out, nothing ticked is said, long answers are indented', () => {
    const form = parseForm('text a "Notes:"\ntext b "Other"\nmulti c "Extras" X | Y')
    expect(formMessage(form, { a: 'one\ntwo', b: ' ', c: [] })).toBe('Notes:\n  one\n  two\nExtras: none')
  })
})

/** Just enough of the page for drawForm: no DOM library is installed. */
class Node {
  kids: (Node | string)[] = []
  attrs: Record<string, string> = {}
  dataset: Record<string, string> = {}
  listeners: Record<string, () => void> = {}
  classList = { toggle() {} }
  textContent = ''
  value = ''
  checked = false
  disabled = false
  hidden = false
  constructor(public tag: string) {}
  setAttribute(key: string, value: string) {
    this.attrs[key] = value
  }
  append(...kids: (Node | string)[]) {
    this.kids.push(...kids)
  }
  addEventListener(name: string, listener: () => void) {
    this.listeners[name] = listener
  }
  getClientRects() {
    return [1]
  }
  all(): Node[] {
    return [this, ...this.kids.flatMap((k) => (typeof k === 'string' ? [] : k.all()))]
  }
}

describe('drawForm', () => {
  const was = globalThis.document
  beforeAll(() => {
    globalThis.document = { createElement: (tag: string) => new Node(tag) } as unknown as Document
  })
  afterAll(() => {
    globalThis.document = was
  })

  function show(kept: unknown, goes = true) {
    const host = new Node('div')
    const sentTexts: string[] = []
    let saved = kept
    let press = () => false
    drawForm(host as unknown as HTMLElement, {
      source: 'text name "Name"\ntoggle ci "CI"',
      state: { get: () => saved, set: (v: unknown) => (saved = v) },
      reply: async (text: string) => (sentTexts.push(text), goes),
      canReply: (change: (can: boolean) => void) => change(true),
      onSendKey: (p: () => boolean) => (press = p),
    } as unknown as BuiltInContext)
    const find = (match: (n: Node) => boolean) => host.all().find(match)!
    return {
      sentTexts,
      saved: () => saved,
      press: () => press(),
      area: find((n) => n.tag === 'textarea'),
      send: find((n) => n.tag === 'button'),
      shown: find((n) => n.attrs.class === 'tkb-form-message'),
      labels: host.all().filter((n) => n.tag === 'label'),
    }
  }

  test('what is shown is what is sent, and it is sent once', async () => {
    const form = show(null)
    expect(form.labels.every((l) => l.attrs.for)).toBe(true)
    form.area.value = '<b>Tk</b>'
    form.area.listeners.input!()
    expect(form.shown.textContent).toBe('Name: <b>Tk</b>\nCI: no')
    expect(form.press()).toBe(true)
    expect(form.press()).toBe(false)
    await Promise.resolve()
    expect(form.sentTexts).toEqual(['Name: <b>Tk</b>\nCI: no'])
    expect(form.saved()).toEqual({ values: { name: '<b>Tk</b>', ci: false }, sent: 'Name: <b>Tk</b>\nCI: no' })
    expect([form.area.disabled, form.send.hidden]).toEqual([true, true])
  })

  test('a sent form reopens showing what was sent', () => {
    const form = show({ values: { name: 'Tk' }, sent: 'Name: Tk\nCI: no' })
    expect(form.shown.textContent).toBe('Name: Tk\nCI: no')
    expect([form.area.value, form.area.disabled, form.send.hidden]).toEqual(['Tk', true, true])
  })

  test("a message that doesn't go can be sent again", async () => {
    const form = show(null, false)
    form.send.listeners.click!()
    await Promise.resolve()
    expect([form.area.disabled, form.send.disabled, form.send.hidden]).toEqual([false, false, false])
  })
})
