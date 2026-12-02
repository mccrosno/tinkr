// The window's one pointer controller. Made at startup, before any plugin loads.

import { PointerController } from './controller'
import { tauriPointer } from './native'
import { browserPointerPage } from './page'

let control: PointerController | null = null

/** Null before `initPointer` (and in tests that don't set one). */
export const pointerControl = () => control

export async function initPointer() {
  if (control) return
  control = new PointerController(tauriPointer, browserPointerPage())
  await control.init()
}

/** Tests put a controller with a fake window and a fake Rust side here. */
export function setPointerControl(next: PointerController | null) {
  control = next
}
