// The window, as the pointer rules see it. Needs a real page; the rules themselves are in
// controller.ts and are tested with a fake one.

import { PENDING_CARDS } from '../ui/modify'
import { findElements, parseTarget } from '../ui/targets'
import { viewport, visibleRect } from '../ui/visible'
import type { PointerPage } from './controller'

const WINDOW_BUTTONS = '[data-tk-part~="window.controls"]'

const rectsOf = (selector: string) => [...document.querySelectorAll(selector)].flatMap((el) => visibleRect(el) ?? [])

/**
 * Starts following the mouse buttons at once: it must be listening before a plugin's own
 * `pointerdown` runs. `isTrusted` means the user did it, not a script.
 */
export function browserPointerPage(): PointerPage {
  /** The plugin whose overlay the main button went down on, while it stays down. */
  let pressed: string | null = null
  let presses = 0
  let buttons = 0
  const follow = (e: PointerEvent) => {
    if (e.isTrusted) buttons = e.buttons
  }
  window.addEventListener(
    'pointerdown',
    (e) => {
      follow(e)
      if (!e.isTrusted || e.button !== 0) return
      presses++
      const box = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-tk-overlay]') : null
      pressed = box?.dataset.tkOverlay ?? null
    },
    true,
  )
  window.addEventListener('pointermove', follow, true)
  for (const type of ['pointerup', 'pointercancel'] as const) {
    window.addEventListener(
      type,
      (e) => {
        follow(e)
        if (e.isTrusted && !(e.buttons & 1)) pressed = null
      },
      true,
    )
  }
  window.addEventListener('blur', () => {
    pressed = null
    buttons = 0
  })

  return {
    scale: () => window.devicePixelRatio,
    viewport,
    focused: () => document.hasFocus(),
    pressedOn: (plugin) => pressed === plugin,
    press: () => presses,
    anyButtonDown: () => buttons !== 0,
    windowButtons: () => rectsOf(WINDOW_BUTTONS),
    pendingCards: () => rectsOf(PENDING_CARDS),
    centreOf(target) {
      for (const el of findElements(parseTarget(target), document)) {
        const seen = visibleRect(el)
        if (seen) return { x: seen.x + seen.width / 2, y: seen.y + seen.height / 2 }
      }
      return null
    },
    watchEnd(end) {
      const up = (e: PointerEvent) => !(e.buttons & 1) && end('buttonUp')
      const cancel = () => end('buttonUp')
      const blur = () => end('blur')
      const key = (e: KeyboardEvent) => {
        if (e.key === 'Escape') end('escape')
      }
      window.addEventListener('pointerup', up, true)
      window.addEventListener('pointercancel', cancel, true)
      window.addEventListener('blur', blur)
      window.addEventListener('keydown', key, true)
      return () => {
        window.removeEventListener('pointerup', up, true)
        window.removeEventListener('pointercancel', cancel, true)
        window.removeEventListener('blur', blur)
        window.removeEventListener('keydown', key, true)
      }
    },
    every(ms, run) {
      const timer = setInterval(run, ms)
      return () => clearInterval(timer)
    },
    now: () => performance.now(),
  }
}
