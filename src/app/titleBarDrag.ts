// Dragging the window by its title bar, on Windows.
//
// Tauri's own `data-tauri-drag-region` asks for a drag as soon as the button goes down,
// so here a drag is only asked for once the pointer has moved with the button held.
//
// The request itself isn't Tauri's `startDragging` either, but our `start_window_drag`
// command (`config.rs`). The Windows library under Tauri (tao 0.37) remembers that a drag
// is going on, ignores further requests, and only forgets when Windows says a move has
// ended. A quick flick lets go before the request arrives, no move starts, and the window
// couldn't be dragged again until it was resized or Tinkr restarted.

/** The two window actions the title bar needs. */
export interface DraggableWindow {
  startDragging(): Promise<void>
  toggleMaximize(): Promise<void>
}

/** How far (in pixels) the pointer moves, button held, before it counts as a drag. */
export const DRAG_DISTANCE = 4

/** Presses on these are theirs, not the title bar's. */
const CONTROLS = 'button, a[href], input, select, textarea, label, summary, [tabindex], [role="button"]'

/**
 * The title bar's `mousedown` handler. `events` is where the rest of the gesture is
 * listened for: the whole page, because the pointer soon leaves a bar this thin.
 */
export function titleBarDrag(win: () => DraggableWindow, events: () => EventTarget = () => window) {
  /** Stops listening for the gesture that's under way. */
  let stop = () => {}

  return (down: MouseEvent) => {
    stop()
    if (down.button !== 0 || (down.target as Element).closest(CONTROLS)) return
    down.preventDefault() // otherwise moving the pointer selects text
    // The second press of a double-click.
    if (down.detail === 2) return void win().toggleMaximize()

    const target = events()
    const move = (e: Event) => {
      const { buttons, screenX, screenY } = e as MouseEvent
      // The button was let go somewhere that didn't tell us.
      if (!(buttons & 1)) return stop()
      if (Math.hypot(screenX - down.screenX, screenY - down.screenY) < DRAG_DISTANCE) return
      stop()
      void win().startDragging()
    }
    stop = () => {
      target.removeEventListener('mousemove', move)
      target.removeEventListener('mouseup', stop)
    }
    target.addEventListener('mousemove', move)
    target.addEventListener('mouseup', stop)
  }
}
