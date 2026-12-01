// What of an element can actually be seen.

import type { Rect } from '../plugins/api'
import { intersect, rectOf } from './geometry'

export const toRect = (r: { x: number; y: number; width: number; height: number }): Rect => rectOf(r.x, r.y, r.width, r.height)

export const viewport = (): Rect => rectOf(0, 0, window.innerWidth, window.innerHeight)

/** Does the element cut off what sticks out of it (a scrolling area, say)? */
export const clips = (style: CSSStyleDeclaration) => style.overflowX !== 'visible' || style.overflowY !== 'visible'

/** Is it drawn at all? Not if hidden or fully transparent, itself or through an ancestor. */
function drawn(el: Element) {
  // `checkVisibility` is recent (WebKitGTK may lack it): fall back to what we can see.
  if (typeof el.checkVisibility === 'function') return el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  const style = getComputedStyle(el)
  return el.getClientRects().length > 0 && style.visibility !== 'hidden' && style.opacity !== '0'
}

/**
 * The part of `el` that's on screen, in window coordinates: inside the window and inside
 * every scrolling (or otherwise clipping) ancestor. Null if none of it is.
 */
export function visibleRect(el: Element): Rect | null {
  if (!el.isConnected || !drawn(el)) return null
  const own = getComputedStyle(el)
  let area = intersect(toRect(el.getBoundingClientRect()), viewport())
  // A fixed element is placed against the window, so ancestors don't cut it off.
  let fixed = own.position === 'fixed'
  for (let up = el.parentElement; area && up && up !== document.body && !fixed; up = up.parentElement) {
    const style = getComputedStyle(up)
    if (clips(style)) area = intersect(area, toRect(up.getBoundingClientRect()))
    fixed = style.position === 'fixed'
  }
  return area
}
