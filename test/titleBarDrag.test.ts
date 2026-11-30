import { describe, expect, test } from 'bun:test'
import { DRAG_DISTANCE, titleBarDrag } from '../src/app/titleBarDrag'

function setup() {
  const calls: string[] = []
  const page = new EventTarget()
  const down = titleBarDrag(
    () => ({
      startDragging: async () => void calls.push('drag'),
      toggleMaximize: async () => void calls.push('maximize'),
    }),
    () => page,
  )
  /** Press the button; `onControl` presses a button inside the bar. */
  const press = ({ button = 0, detail = 1, onControl = false } = {}) => {
    let prevented = false
    down({
      button,
      detail,
      screenX: 100,
      screenY: 100,
      target: { closest: () => (onControl ? {} : null) },
      preventDefault: () => (prevented = true),
    } as unknown as MouseEvent)
    return prevented
  }
  const move = (dx: number, buttons = 1) =>
    page.dispatchEvent(Object.assign(new Event('mousemove'), { buttons, screenX: 100 + dx, screenY: 100 }))
  const release = () => page.dispatchEvent(new Event('mouseup'))
  return { calls, press, move, release }
}

describe('title bar dragging', () => {
  test('a plain click asks for nothing', () => {
    const { calls, press, move, release } = setup()
    press()
    release()
    move(50)
    expect(calls).toEqual([])
  })

  test('moving with the button held starts one drag', () => {
    const { calls, press, move } = setup()
    expect(press()).toBe(true)
    move(DRAG_DISTANCE - 1)
    expect(calls).toEqual([])
    move(DRAG_DISTANCE)
    move(40)
    expect(calls).toEqual(['drag'])
  })

  test('a release that was missed ends the gesture', () => {
    const { calls, press, move } = setup()
    press()
    move(1, 0)
    move(40)
    expect(calls).toEqual([])
  })

  test('a double-click maximizes', () => {
    const { calls, press, move, release } = setup()
    press()
    release()
    press({ detail: 2 })
    move(40)
    expect(calls).toEqual(['maximize'])
  })

  test('buttons in the bar and other mouse buttons are left alone', () => {
    const { calls, press, move } = setup()
    expect(press({ onControl: true })).toBe(false)
    move(40)
    expect(press({ button: 2 })).toBe(false)
    move(40)
    expect(calls).toEqual([])
  })
})
