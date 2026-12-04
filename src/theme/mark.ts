// Tinkr's mark: a T made of split panels, on a rounded tile. The logo in the page
// (AppLogo.vue), the window's icon (windowIcon.ts) and the fixed icons in
// src-tauri/icons (src-tauri/icons/icon.svg) are all this one drawing.

/** The tile is MARK_SIZE square with corners of this radius. */
export const MARK_SIZE = 512
export const MARK_RADIUS = 112
/** The letter and panes are drawn on the full square, then shrunk to leave a margin. */
export const MARK_INSET = 56
export const MARK_SCALE = (MARK_SIZE - 2 * MARK_INSET) / MARK_SIZE

/** The top and middle panels joined into one letter. */
export const MARK_LETTER =
  'M76 48H436Q464 48 464 76V148Q464 176 436 176H352Q328 176 328 200V436Q328 464 300 464H212Q184 464 184 436V200Q184 176 160 176H76Q48 176 48 148V76Q48 48 76 48Z'

/** The three panels behind it. */
export const MARK_PANES = [
  'M76 200H132Q160 200 160 228V436Q160 464 132 464H76Q48 464 48 436V228Q48 200 76 200Z',
  'M380 200H436Q464 200 464 228V320Q464 348 436 348H380Q352 348 352 320V228Q352 200 380 200Z',
  'M380 372H436Q464 372 464 400V436Q464 464 436 464H380Q352 464 352 436V400Q352 372 380 372Z',
]

// The colors, from the theme's tokens. --tk-solid-bg is set when --tk-bg is see-through.
export const MARK_TILE_COLOR = 'var(--tk-solid-bg, var(--tk-bg))'
export const MARK_LETTER_COLOR = 'var(--tk-accent)'
export const MARK_PANE_COLOR = `color-mix(in srgb, var(--tk-accent) 28%, ${MARK_TILE_COLOR})`
