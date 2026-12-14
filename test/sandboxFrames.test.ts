import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// The script the preload (electron/preload.cjs) runs in a sandboxed frame, taken out of that file and run here against a
// stand-in window. Whether it runs at all (a frame with no origin, not the top one) is the `if` around it in the preload.
const preload = readFileSync(join(import.meta.dir, '../electron/preload.cjs'), 'utf8')
const script = /webFrame\.executeJavaScript\(`([^`]*)`\)/.exec(preload)?.[1]
if (!script) throw new Error('the WebRTC script is no longer in electron/preload.cjs')

function frame() {
  const window: Record<string, unknown> = { RTCPeerConnection: class {}, webkitRTCPeerConnection: class {} }
  new Function('window', script!)(window)
  return window
}

describe('the script in a sandboxed frame', () => {
  test('takes WebRTC from the page, for good', () => {
    const window = frame()
    expect(window.RTCPeerConnection).toBeUndefined()
    expect(window.webkitRTCPeerConnection).toBeUndefined()
    expect(() => {
      window.RTCPeerConnection = class {}
    }).toThrow()
    expect(Reflect.deleteProperty(window, 'RTCPeerConnection')).toBe(false)
  })
})
