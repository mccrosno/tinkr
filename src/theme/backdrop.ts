// The native half of see-through: what the system draws behind the window. The window
// itself is always created able to be see-through (see window.cjs);
// while the page paints a solid background, nothing shows.
//
// On Windows: "acrylic" and "mica" are drawn by the desktop window manager. They add a
// grey layer of their own, which theme colors fade into, and turn solid while Tinkr
// isn't the active window or Windows' "Transparency effects" are off. "blur" only blurs,
// so theme colors stay true, but it relies on an undocumented call that can lag or
// flicker while the window moves (window-vibrancy's documentation says so). Linux can
// only show the desktop as it is. macOS needs private APIs for a see-through window,
// which Tinkr doesn't turn on.

import { host } from '../host'
import type { Backdrop } from './transparency'

export function supportedBackdrops(userAgent = navigator.userAgent): Backdrop[] {
  if (userAgent.includes('Windows')) return ['clear', 'blur', 'acrylic', 'mica']
  if (userAgent.includes('Mac')) return []
  return ['clear']
}

/** The window calls this needs. */
export interface EffectWindow {
  setEffects(effects: { effects: Effect[] }): Promise<void>
  clearEffects(): Promise<void>
  setTheme(theme: 'dark' | 'light' | null): Promise<void>
}

/** What the system can draw behind the window (the names are the contract's backdrops). */
type Effect = Exclude<Backdrop, 'clear'>

const EFFECTS: Record<Backdrop, Effect | null> = { clear: null, blur: 'blur', acrylic: 'acrylic', mica: 'mica' }

/** The real window: one `window.setBackdrop` call does what clearing then setting an effect did. */
const hostWindow: EffectWindow = {
  setEffects: ({ effects }) => host.window.setBackdrop({ backdrop: effects[0] ?? 'clear' }),
  clearEffects: () => host.window.setBackdrop({ backdrop: 'clear' }),
  setTheme: (theme) => host.window.setTheme({ theme }),
}

/**
 * A function that puts a backdrop behind the window (null = none). `scheme` tints the
 * system's effects dark or light to match the theme. Calls run one after another. The
 * first call always reaches the system, even for "none": an effect stays on the window
 * when the page is reloaded.
 */
export function backdropSetter(report: (message: string) => void, win: () => EffectWindow = () => hostWindow) {
  let last: string | null = null
  let queue: Promise<void> = Promise.resolve()

  return (backdrop: Backdrop | null, scheme: 'dark' | 'light' | null) => {
    const wanted = backdrop ? `${backdrop} ${scheme}` : 'off'
    if (wanted === last) return queue
    last = wanted
    queue = queue
      .then(async () => {
        const w = win()
        // One effect doesn't replace another: take the old one off first.
        await w.clearEffects()
        await w.setTheme(backdrop ? scheme : null)
        const effect = backdrop && EFFECTS[backdrop]
        if (effect) await w.setEffects({ effects: [effect] })
      })
      .catch((e) => report(`couldn't change what shows behind the window: ${String(e)}`))
    return queue
  }
}
