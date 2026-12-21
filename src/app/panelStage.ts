// A place outside the window where a panel is drawn for its picture (the `screenshot` tool), so a panel that is closed,
// hidden or behind another tab can be photographed without being shown to the user.
//
// A panel's content is one persistent element (`PanelEntry.el`) that `PanelHost` moves in and out of the dock. The stage
// borrows that element for the length of the picture and gives it back to the place it came from, so nothing is rebuilt
// and the layout is never touched. The stage lies to the right of the window, which Chromium doesn't show but can
// still paint when the picture is asked for with `captureBeyondViewport` (`electron/src/captureRect.cjs`).

/** How big a panel is drawn when it has no place on screen. Roomy enough for a typical side or bottom card. */
export const STAGE_SIZE = { width: 900, height: 640 }

/** How far past the window's right edge the stage starts, so no part of it is ever on screen. */
const GAP = 200

export interface Staged {
  /** Where the panel is on the page, in CSS pixels (the same numbers `getBoundingClientRect` gives). */
  rect: { left: number; top: number; width: number; height: number }
  /** Hands the element back and removes the stage. Safe to call twice. */
  release(): void
}

/**
 * Moves `el` into a stage outside the window. `release` puts it back before the sibling it had, or into
 * `fallback` (the parking box) if the place it came from is gone, so it is never left in the stage.
 */
export function stageElement(el: HTMLElement, size = STAGE_SIZE, fallback: () => Element | null = () => document.getElementById('tk-parking')): Staged {
  const parent = el.parentNode
  const next = el.nextSibling
  const stage = document.createElement('div')
  stage.dataset.tkStage = ''
  stage.setAttribute('aria-hidden', 'true')
  // The same box a dock card gives its content (see PanelHost), at a fixed size, and covered by nothing it could click.
  stage.style.cssText = `position:fixed;top:0;left:${window.innerWidth + GAP}px;width:${size.width}px;height:${size.height}px;display:flex;flex-direction:column;overflow:hidden;pointer-events:none;background:var(--tk-window, transparent);`
  document.body.append(stage)
  stage.append(el)

  let released = false
  return {
    rect: { left: window.innerWidth + GAP, top: 0, width: size.width, height: size.height },
    release() {
      if (released) return
      released = true
      if (el.parentNode === stage) {
        if (parent?.isConnected) parent.insertBefore(el, next && next.parentNode === parent ? next : null)
        else fallback()?.append(el)
      }
      stage.remove()
    },
  }
}
