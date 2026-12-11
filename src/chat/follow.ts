// Whether the chat should keep itself at the end as it grows. It does while the user is
// there; scrolling up stops it, and coming back to the end starts it again.

export interface ScrollPosition {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}

/** Coming back this close to the end is enough to follow again. */
const NEAR = 40

export const fromEnd = (el: ScrollPosition) => el.scrollHeight - el.scrollTop - el.clientHeight

/** What following becomes after a scroll. `lastTop` is where the scroll before left it. */
export function followAfterScroll(following: boolean, el: ScrollPosition, lastTop: number): boolean {
  // At the end (a pixel or two of rounding with zoomed text), however it got there.
  if (fromEnd(el) <= 2) return true
  // Any move up is the user reading, even a small one: pulling them back would fight them.
  if (el.scrollTop < lastTop) return false
  if (fromEnd(el) <= NEAR) return true
  // Moved down but not far enough, or the reply grew since the last jump to the end.
  return following
}

/** After the user folds something open or shut, only where they ended up counts. */
export const followAfterFold = (el: ScrollPosition) => fromEnd(el) <= NEAR
