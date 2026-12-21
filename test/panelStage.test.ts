import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { installDom } from './dom'
import { stageElement, STAGE_SIZE } from '../src/app/panelStage'

let dom: ReturnType<typeof installDom>

beforeEach(() => {
  dom = installDom()
  Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true })
})
afterEach(() => dom.uninstall())

/** A host with three children, the middle one being the panel's element. */
function dockWithPanel() {
  const host = document.createElement('div')
  const before = document.createElement('span')
  const el = document.createElement('div')
  const after = document.createElement('span')
  host.append(before, el, after)
  document.body.append(host)
  return { host, before, el, after }
}

describe('drawing a panel outside the window', () => {
  test('the element is moved into a stage that lies past the right edge of the window', () => {
    const { el } = dockWithPanel()
    const staged = stageElement(el)
    const stage = el.parentElement!
    expect(stage.hasAttribute('data-tk-stage')).toBe(true)
    expect(stage.getAttribute('aria-hidden')).toBe('true')
    expect(stage.style.position).toBe('fixed')
    expect(staged.rect).toEqual({ left: 1200, top: 0, width: STAGE_SIZE.width, height: STAGE_SIZE.height })
    expect(stage.style.left).toBe('1200px')
    // Nothing in it can be clicked.
    expect(stage.style.pointerEvents).toBe('none')
    staged.release()
  })

  test('release puts the element back where it was, between its old siblings, and removes the stage', () => {
    const { host, before, el, after } = dockWithPanel()
    const staged = stageElement(el)
    expect([...host.children]).toEqual([before, after])
    staged.release()
    expect([...host.children]).toEqual([before, el, after])
    expect(document.querySelector('[data-tk-stage]')).toBeNull()
  })

  test('an element that was the last child goes back last', () => {
    const host = document.createElement('div')
    const first = document.createElement('i')
    const el = document.createElement('div')
    host.append(first, el)
    document.body.append(host)
    const staged = stageElement(el)
    staged.release()
    expect([...host.children]).toEqual([first, el])
  })

  test('releasing twice does nothing the second time', () => {
    const { host, el } = dockWithPanel()
    const staged = stageElement(el)
    staged.release()
    host.append(document.createElement('hr')) // something happened in between
    staged.release()
    expect(host.contains(el)).toBe(true)
    expect(document.querySelectorAll('[data-tk-stage]').length).toBe(0)
  })

  test('if the place it came from has gone, it goes to the fallback and is never left in the stage', () => {
    const { host, el } = dockWithPanel()
    const parking = document.createElement('div')
    document.body.append(parking)
    const staged = stageElement(el, STAGE_SIZE, () => parking)
    host.remove() // the dock closed the card while the picture was taken
    staged.release()
    expect(el.parentElement).toBe(parking)
    expect(document.querySelector('[data-tk-stage]')).toBeNull()
  })

  test('if a sibling it was in front of has been moved, it goes at the end instead of throwing', () => {
    const { host, before, el, after } = dockWithPanel()
    const staged = stageElement(el)
    after.remove()
    staged.release()
    expect([...host.children]).toEqual([before, el])
  })

  test('a different size is used for the stage', () => {
    const { el } = dockWithPanel()
    const staged = stageElement(el, { width: 300, height: 200 })
    expect(staged.rect.width).toBe(300)
    expect(el.parentElement!.style.height).toBe('200px')
    staged.release()
  })
})
