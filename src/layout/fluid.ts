// A resize that follows the pointer on both axes. It starts on one sash, moving along
// that sash's own axis. Where the sash meets another one (a T or a cross), moving the
// pointer away from its line far enough starts moving the other sash too, so a drag can
// bend from up and down to sideways without letting go, and a drag started at the
// meeting itself moves both from the first pixel. Pure: the dock gives it the resizers.

/** How far (px) the pointer has to leave the sash's own line before the other sash follows. */
export const CROSS_START = 6

export type Axis2 = 'x' | 'y'

export interface FluidInput {
  /** The sash that was pressed moves along this axis. */
  own: Axis2
  /** Where the pointer was when it was pressed. */
  from: { x: number; y: number }
  /** The resizer for the sash that was pressed. */
  ownResize: (delta: number) => void
  /** Makes the resizer for the sash it meets, when it starts following; null if it meets none. */
  other: (() => (delta: number) => void) | null
  /** Pressed on the meeting itself: both move at once. */
  corner?: boolean
  /** Called once, when the second sash starts following. */
  onBoth?: () => void
}

/** Returns what to call with the pointer's position each time it moves. */
export function fluidResize(input: FluidInput): (x: number, y: number) => void {
  const { own, from, ownResize, other, corner, onBoth } = input
  const alongOwn = (p: { x: number; y: number }) => (own === 'x' ? p.x - from.x : p.y - from.y)
  const across = (p: { x: number; y: number }) => (own === 'x' ? p.y - from.y : p.x - from.x)
  let follow: ((delta: number) => void) | null = null
  let origin = 0
  const engage = (at: { x: number; y: number }) => {
    follow = other!()
    origin = own === 'x' ? at.y : at.x
    onBoth?.()
  }
  if (corner && other) engage(from)
  return (x, y) => {
    const at = { x, y }
    ownResize(alongOwn(at))
    if (!other) return
    if (!follow && Math.abs(across(at)) >= CROSS_START) engage(at)
    // From where it started following, so it doesn't jump by the distance that took.
    if (follow) follow((own === 'x' ? y : x) - origin)
  }
}
