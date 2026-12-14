// The Rust side of holding and moving the pointer (electron/src/pointer.cjs), behind an
// interface so the rules around it can be tested without Tauri.

import type { PointerEvent } from '../../shared/host'
import { host, openStream, type HostStream } from '../host'
import type { Rect } from '../plugins/api'

/** What a hold reports. `dx` and `dy` are CSS pixels; `time` is Windows' event clock. */
export type NativeEvent = PointerEvent

/** Areas and points are in the window's CSS pixels; `scale` turns them into screen pixels. */
export interface PointerNative {
  supported(): Promise<boolean>
  hold(area: Rect, scale: number, onEvent: (event: NativeEvent) => void): Promise<number>
  area(id: number, area: Rect, scale: number): Promise<void>
  alive(id: number): Promise<void>
  release(id: number): Promise<void>
  move(x: number, y: number, scale: number, hold: number | null): Promise<void>
}

/** The stream of each hold in progress, kept until the hold ends so its listener doesn't outlive it. */
const streams = new Map<number, HostStream>()
const endStream = (id: number) => {
  streams.get(id)?.close()
  streams.delete(id)
}

export const hostPointer: PointerNative = {
  supported: () => host.pointer.supported(),
  async hold(area, scale, onEvent) {
    // Listen before asking: events can arrive as soon as the hold starts. The hold's id isn't known yet, so the listener looks it up.
    let held: number | null = null
    const stream = openStream('pointer', (event) => {
      onEvent(event)
      if (event.type === 'released' && held !== null) endStream(held)
    })
    try {
      held = await host.pointer.hold({ area, scale, stream: stream.id })
    } catch (e) {
      stream.close()
      throw e
    }
    streams.set(held, stream)
    return held
  },
  area: (id, area, scale) => host.pointer.area({ id, area, scale }),
  alive: (id) => host.pointer.alive({ id }),
  async release(id) {
    try {
      await host.pointer.release({ id })
    } finally {
      endStream(id)
    }
  },
  move: (x, y, scale, hold) => host.pointer.move({ x, y, scale, hold }),
}
