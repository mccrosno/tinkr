// Where the native view goes and what to cut out of it (test/browser.test.ts).
//
// The view is drawn above all of Tinkr's page. So that menus, dialogs and drags aren't
// hidden behind it, every floating element carries `data-tk-floating`, and its rectangle
// becomes a hole in the view. `data-tk-floating="all"` removes the whole view: a drag
// needs every pointer movement, which the view would otherwise swallow.

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export interface Floating {
  box: Box
  /** Hide the whole view, wherever this is. */
  all: boolean
}

export interface Placement {
  /** Physical pixels from the top left of the page. */
  bounds: Box
  /** Physical pixels from the top left of the view. */
  holes: Box[]
  visible: boolean
}

/** Rounds the edges, not the size, so that neighbors still meet. */
function physical(box: Box, scale: number): Box {
  const x = Math.round(box.x * scale)
  const y = Math.round(box.y * scale)
  return { x, y, width: Math.round((box.x + box.width) * scale) - x, height: Math.round((box.y + box.height) * scale) - y }
}

/**
 * `view` is the part of the panel's page area that's on screen (null = none), in CSS
 * pixels like the floating boxes. Null result = hide the view where it is.
 */
export function placementOf(view: Box | null, floating: Floating[], scale: number): Placement | null {
  if (!view || view.width < 1 || view.height < 1 || floating.some((f) => f.all)) return null
  const bounds = physical(view, scale)
  const holes: Box[] = []
  for (const { box } of floating) {
    // Rounded outwards, so no sliver of the page is left over the floating element.
    const left = Math.max(0, Math.floor(box.x * scale) - bounds.x)
    const top = Math.max(0, Math.floor(box.y * scale) - bounds.y)
    const right = Math.min(bounds.width, Math.ceil((box.x + box.width) * scale) - bounds.x)
    const bottom = Math.min(bounds.height, Math.ceil((box.y + box.height) * scale) - bounds.y)
    if (right > left && bottom > top) holes.push({ x: left, y: top, width: right - left, height: bottom - top })
  }
  return { bounds, holes, visible: true }
}

/** Where an element is stacked among the floating panels (`data-tk-z`); null if it has no say. */
const layerOf = (el: HTMLElement) => (el.dataset.tkZ === undefined ? null : Number(el.dataset.tkZ))

/**
 * Is `el` over the page area? What holds the area never is (the browser may itself be in a
 * floating panel), nor is a floating panel under the one that does.
 */
export function coversArea(el: { contains(other: never): boolean }, layer: number | null, area: unknown, areaLayer: number | null) {
  if (area && el.contains(area as never)) return false
  return layer === null || areaLayer === null || layer > areaLayer
}

/** The floating elements over `area` (the browser's page area) now. */
export function floatingElements(area: Element | null = null, root: ParentNode = document): Floating[] {
  const holder = area?.closest<HTMLElement>('[data-tk-z]') ?? null
  return [...root.querySelectorAll<HTMLElement>('[data-tk-floating]')]
    .filter((el) => coversArea(el, layerOf(el), area, holder ? layerOf(holder) : null))
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ el, r }) => r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden')
    .map(({ el, r }) => ({ box: { x: r.x, y: r.y, width: r.width, height: r.height }, all: el.dataset.tkFloating === 'all' }))
}
