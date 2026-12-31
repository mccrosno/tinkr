import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { PartIndex } from '../src/ui/partIndex'

const ROWS = '[data-tk-part~="chat.message"]'

let window: Window
let document: Document
let index: PartIndex
let scans: number

beforeEach(() => {
  window = new Window()
  document = window.document as unknown as Document
  document.body.innerHTML = '<div id="list"><p data-tk-part="chat.message">one</p></div>'
  scans = 0
  const real = document.querySelectorAll.bind(document)
  document.querySelectorAll = ((selector: string) => (scans++, real(selector))) as Document['querySelectorAll']
  index = new PartIndex(() => document)
})

afterEach(async () => {
  index.stop()
  await window.happyDOM.close()
})

const count = (selector = ROWS) => index.querySelectorAll(selector).length
const list = () => document.getElementById('list')!
const message = () => {
  const p = document.createElement('p')
  p.setAttribute('data-tk-part', 'chat.message')
  return p
}

describe('PartIndex', () => {
  test('scans once while the parts are unchanged', () => {
    expect(count()).toBe(1)
    list().setAttribute('style', 'color: red')
    list().className = 'x'
    list().firstElementChild!.textContent = 'still one'
    list().append(document.createElement('span'))
    expect(count()).toBe(1)
    expect(scans).toBe(1)
  })

  test('sees a part added or removed at once, however deep', () => {
    expect(count()).toBe(1)
    const wrapper = document.createElement('div')
    wrapper.append(message())
    list().append(wrapper)
    expect(count()).toBe(2)
    wrapper.remove()
    expect(count()).toBe(1)
  })

  test('sees changes that arrived between two lookups', async () => {
    expect(count()).toBe(1)
    list().append(message())
    await new Promise((r) => setTimeout(r, 0))
    expect(count()).toBe(2)
  })

  test('sees a part renamed, and a state or role changed', () => {
    const pending = '[data-tk-part~="chat.permission"][data-tk-state~="pending"]'
    expect(count(pending)).toBe(0)
    const card = list().firstElementChild!
    card.setAttribute('data-tk-part', 'chat.permission')
    expect(count()).toBe(0)
    expect(count(pending)).toBe(0)
    card.setAttribute('data-tk-state', 'pending')
    expect(count(pending)).toBe(1)
  })

  test("a caller can't change what is remembered", () => {
    index.querySelectorAll(ROWS).length = 0
    expect(count()).toBe(1)
  })
})
