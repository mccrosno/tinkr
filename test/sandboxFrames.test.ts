import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// The script Tinkr runs in every frame, run here against a stand-in window.
const script = readFileSync(join(import.meta.dir, '../src-tauri/src/sandbox.js'), 'utf8')

function frame(origin: string, isTop = false) {
  const window: Record<string, unknown> = { origin, RTCPeerConnection: class {}, webkitRTCPeerConnection: class {} }
  window.top = isTop ? window : {}
  new Function('window', script)(window)
  return window
}

describe('the script in every frame', () => {
  test('takes WebRTC from a sandboxed page, for good', () => {
    const window = frame('null')
    expect(window.RTCPeerConnection).toBeUndefined()
    expect(window.webkitRTCPeerConnection).toBeUndefined()
    expect(() => {
      window.RTCPeerConnection = class {}
    }).toThrow()
    expect(Reflect.deleteProperty(window, 'RTCPeerConnection')).toBe(false)
  })

  test("leaves Tinkr's own page and ordinary frames alone", () => {
    expect(frame('tauri://localhost', true).RTCPeerConnection).toBeDefined()
    expect(frame('null', true).RTCPeerConnection).toBeDefined()
    expect(frame('https://example.com').RTCPeerConnection).toBeDefined()
  })
})
