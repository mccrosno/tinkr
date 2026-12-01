// Safe mode: Tinkr without the plugins on disk, for when one of them breaks it. Turned
// on by the user (a fixed shortcut, a command, or Settings; saved as `plugins.safeMode`,
// so it holds after a restart) or by the startup guard after a crash loop.

import { prefs } from '../app/preferences'
import { usePlugins } from '../stores/plugins'

/** What the shortcut is called. It's fixed: no setting or plugin can take it away. */
export const SAFE_MODE_KEYS = 'Ctrl+Alt+Shift+S'

export function isSafeModeShortcut(e: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'code'>) {
  // `code` is the physical key, so it works whatever the layout makes of it.
  return (e.ctrlKey || e.metaKey) && e.altKey && e.shiftKey && e.code === 'KeyS'
}

/**
 * Listen for the shortcut. Call before plugins load: a capture listener on `window` added
 * first runs first, so a plugin's own can't swallow the key.
 */
export function watchSafeModeShortcut(target: Window = window) {
  target.addEventListener(
    'keydown',
    (e) => {
      if (!isSafeModeShortcut(e)) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (!e.repeat) toggleSafeMode()
    },
    true,
  )
}

/**
 * Turn safe mode on or off. This only records the choice; boot.ts watches it and has the
 * loader unload or load the plugins.
 */
export function setSafeMode(on: boolean) {
  const plugins = usePlugins()
  prefs.safeMode.set(on)
  // Turned on by a crash loop, with no saved choice to change: end it directly.
  if (!on && plugins.safeMode === 'crashes') leftCrashMode()
}

export function toggleSafeMode() {
  setSafeMode(!(usePlugins().safeMode || prefs.safeMode.get()))
}

/** Set by boot.ts: what leaving a crash loop's safe mode does. */
let leftCrashMode: () => void = () => {}
export function onLeaveCrashMode(run: () => void) {
  leftCrashMode = run
}
