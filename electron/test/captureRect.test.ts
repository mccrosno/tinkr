import { describe, expect, test } from 'bun:test'
/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-ignore plain CommonJS
import { captureRect, checkedRect, MAX_SIDE } from '../src/captureRect.cjs'

const rect = { x: 1200, y: 0, width: 900, height: 640, scale: 1 }

/** A stand-in for `webContents.debugger`. */
function fakeDebugger(opts: { attached?: boolean; reply?: unknown; attachFails?: boolean } = {}) {
  const calls: { method: string; params: unknown }[] = []
  let attached = opts.attached ?? false
  let attaches = 0
  let detaches = 0
  const debuggerLike = {
    isAttached: () => attached,
    attach: () => {
      if (opts.attachFails) throw new Error('already in use')
      attached = true
      attaches++
    },
    detach: () => {
      attached = false
      detaches++
    },
    sendCommand: async (method: string, params: unknown) => {
      calls.push({ method, params })
      return 'reply' in opts ? opts.reply : { data: Buffer.from('PNGDATA').toString('base64') }
    },
  }
  return { wc: { debugger: debuggerLike }, calls, counts: () => ({ attaches, detaches, attached }) }
}

describe('checking a rectangle from the page', () => {
  test('accepts a normal one and returns it', () => {
    expect(checkedRect(rect)).toEqual(rect)
  })
  test('refuses anything that is not a finite number', () => {
    for (const bad of [{ ...rect, x: NaN }, { ...rect, y: Infinity }, { ...rect, width: '9' }, { ...rect, scale: undefined }, null]) {
      expect(() => checkedRect(bad as never)).toThrow()
    }
  })
  test('refuses an empty or negative size and a silly scale', () => {
    expect(() => checkedRect({ ...rect, width: 0 })).toThrow('above 0')
    expect(() => checkedRect({ ...rect, height: -5 })).toThrow('above 0')
    expect(() => checkedRect({ ...rect, scale: 0 })).toThrow('scale')
    expect(() => checkedRect({ ...rect, scale: 9 })).toThrow('scale')
  })
  test('refuses a picture too large on a side, in device pixels', () => {
    expect(() => checkedRect({ ...rect, width: MAX_SIDE + 1 })).toThrow('pixels')
    expect(() => checkedRect({ ...rect, height: MAX_SIDE, scale: 2 })).toThrow('pixels')
    expect(() => checkedRect({ ...rect, width: MAX_SIDE, scale: 1 })).not.toThrow()
  })
})

describe('taking a picture beyond the viewport', () => {
  test('asks for a PNG of the rectangle, painted beyond the viewport, and returns its bytes', async () => {
    const f = fakeDebugger()
    const png = await captureRect(f.wc, rect)
    expect(png.toString()).toBe('PNGDATA')
    expect(f.calls).toEqual([
      { method: 'Page.captureScreenshot', params: { format: 'png', captureBeyondViewport: true, clip: { x: 1200, y: 0, width: 900, height: 640, scale: 1 } } },
    ])
  })

  test('attaches only for the call and lets go afterwards', async () => {
    const f = fakeDebugger()
    await captureRect(f.wc, rect)
    expect(f.counts()).toEqual({ attaches: 1, detaches: 1, attached: false })
  })

  test('lets go even when the picture fails', async () => {
    const f = fakeDebugger({ reply: {} })
    await expect(captureRect(f.wc, rect)).rejects.toBe("The page didn't give a picture.")
    expect(f.counts().attached).toBe(false)
  })

  test("leaves a debugger that something else (DevTools) holds attached", async () => {
    const f = fakeDebugger({ attached: true })
    await captureRect(f.wc, rect)
    expect(f.counts()).toEqual({ attaches: 0, detaches: 0, attached: true })
  })

  test('says so when it cannot attach', async () => {
    const f = fakeDebugger({ attachFails: true })
    await expect(captureRect(f.wc, rect)).rejects.toContain("Couldn't start the capture")
  })

  test('does not touch the debugger for a rectangle that is refused', async () => {
    const f = fakeDebugger()
    await expect(captureRect(f.wc, { ...rect, width: 0 })).rejects.toBeDefined()
    expect(f.calls.length).toBe(0)
    expect(f.counts().attaches).toBe(0)
  })
})
