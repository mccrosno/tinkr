// The Rust side of holding and moving the pointer (src-tauri/src/pointer.rs), behind an
// interface so the rules around it can be tested without Tauri.

import { Channel, invoke } from '@tauri-apps/api/core'
import type { Rect } from '../plugins/api'

/** What a hold reports. `dx` and `dy` are CSS pixels; `time` is Windows' event clock. */
export type NativeEvent = { type: 'push'; dx: number; dy: number; time: number } | { type: 'released'; reason: string }

/** Areas and points are in the window's CSS pixels; `scale` turns them into screen pixels. */
export interface PointerNative {
  supported(): Promise<boolean>
  hold(area: Rect, scale: number, onEvent: (event: NativeEvent) => void): Promise<number>
  area(id: number, area: Rect, scale: number): Promise<void>
  alive(id: number): Promise<void>
  release(id: number): Promise<void>
  move(x: number, y: number, scale: number, hold: number | null): Promise<void>
}

export const tauriPointer: PointerNative = {
  supported: () => invoke<boolean>('pointer_supported'),
  hold(area, scale, onEvent) {
    const events = new Channel<NativeEvent>()
    events.onmessage = onEvent
    return invoke<number>('pointer_hold', { area, scale, onEvent: events })
  },
  area: (id, area, scale) => invoke('pointer_area', { id, area, scale }),
  alive: (id) => invoke('pointer_alive', { id }),
  release: (id) => invoke('pointer_release', { id }),
  move: (x, y, scale, hold) => invoke('pointer_move', { x, y, scale, hold }),
}
