// A time budget for what plugins run on the editor's main thread (decorators, fold labels).
//
// A plugin that is too slow would make typing and scrolling stutter. Each call is timed:
// going over the budget three times in a row, or once by ten times, turns that plugin's
// part off and says so (in its Console), so one slow plugin can't freeze the window.
// Asking it to refresh switches it on again.

/** What is timed: one decorator, fold label, or anything else a plugin gave. */
export interface Timed {
  /** In a row, how many calls were over the budget. */
  strikes: number
  /** Turned off for being too slow. */
  off: boolean
  /** Names it in the message (`decorator "vowels"`). */
  what: string
  /** Where the message goes (the plugin's Console). */
  report?(message: string): void
}

/** The time (ms) a call may take. */
export const BUDGET = { viewport: 40, document: 150, fold: 20 } as const
/** How many slow calls in a row turn it off. */
export const STRIKES = 3
/** One call this many times over the budget turns it off at once. */
export const FAR_OVER = 10

const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/** Run `fn` and time it. When `thing` is off, `fn` isn't run and `fallback` is returned. */
export function timed<T>(thing: Timed, budgetMs: number, fn: () => T, fallback: T, now: () => number = clock): T {
  if (thing.off) return fallback
  const start = now()
  try {
    return fn()
  } finally {
    const took = now() - start
    if (took <= budgetMs) thing.strikes = 0
    else if (took > budgetMs * FAR_OVER || ++thing.strikes >= STRIKES) {
      thing.off = true
      thing.report?.(
        `${thing.what} took ${Math.round(took)} ms (the budget is ${budgetMs} ms) ${took > budgetMs * FAR_OVER ? 'once' : `${STRIKES} times in a row`}, so it was turned off to keep the editor responsive. ` +
          'Make it do less per call (work on the text it is given, not the whole file), then reload the plugin or call refresh() to turn it on again.',
      )
    }
  }
}

/** Switch a timed thing back on, with a clean count. */
export function reset(thing: Timed) {
  thing.off = false
  thing.strikes = 0
}
