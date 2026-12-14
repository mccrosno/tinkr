// Dev mode (Settings > Console): errors thrown by Tinkr's own interface are written to the
// Console, under "tinkr", instead of only to the browser's developer console, which a
// packaged app has no way to open. Plugins' errors are always logged (plugins/uncaught.ts);
// this adds the rest. Off by default, so a harmless glitch doesn't light up the error dot.

import { prefs } from './preferences'
import { usePlugins } from '../stores/plugins'

/** Browsers report this when a resize happens mid-frame: harmless, and very frequent. */
const NOISE = /ResizeObserver loop/i

/** The same message in a short window is one problem, not a hundred (a failing handler can fire on every frame). */
const REPEAT_MS = 2000
const last = new Map<string, number>()

export const describeError = (e: unknown): string =>
  e instanceof Error ? `${e.name}: ${e.message}\n${e.stack ?? ''}`.trim() : String(e)

/**
 * Log an error of Tinkr's own. `where` says what was running ("event handler", "render function"...).
 * Returns whether it was logged. Does nothing unless dev mode is on.
 */
export function reportTinkrError(error: unknown, where = '', now = Date.now()): boolean {
  if (!prefs.devMode.get()) return false
  const text = describeError(error)
  if (NOISE.test(text)) return false
  const seen = last.get(text)
  if (seen !== undefined && now - seen < REPEAT_MS) return false
  last.set(text, now)
  if (last.size > 50) last.delete(last.keys().next().value!)
  usePlugins().addLog('tinkr', 'error', where ? `${where}: ${text}` : text)
  return true
}

/**
 * Vue catches errors thrown in event handlers, watchers and render functions itself and only
 * calls `console.error`, so `window` never hears of them. This is the app's `errorHandler`.
 */
export function vueErrorHandler(error: unknown, _instance: unknown, info: string) {
  console.error(error)
  reportTinkrError(error, info)
}
