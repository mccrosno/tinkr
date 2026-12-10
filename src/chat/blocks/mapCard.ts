// Drawing a `map` block: places and routes over OpenStreetMap's tiles, which Tinkr draws
// itself (no map library). Showing a reply fetches nothing: until the user presses Load
// (or has said maps may always load), the places are drawn on a plain grid and listed.
// The text, projection and tile maths are in mapModel.ts; the tiles come from
// ../../app/mapTiles.ts.

import { loadTile, mapTiles, TileSkipped } from '../../app/mapTiles'
import { openWebLink } from '../../app/openLink'
import type { HoverContent } from '../../plugins/api'
import { clipText, el, GROW, svg } from './dom'
import {
  fitView,
  formatCoordinates,
  formatKm,
  parseMap,
  panBy,
  project,
  routeKm,
  distanceKm,
  tileSite,
  toScreen,
  visibleTiles,
  zoomAt,
  MAX_ZOOM,
  type MapSpec,
  type MapView,
  type Point,
} from './mapModel'
import type { BuiltInContext } from './nextCard'

/** Below this width (the card's own) the map gives way to the list, with a button to show it. */
const NARROW = 300
const NEAR = 14
const LABELS = 25
const STEP = 80
const ROUTE_COLORS = 8
const COPYRIGHT = 'https://www.openstreetmap.org/copyright'

/** What the hover card says about a place: its note, where it is, and its neighbours on routes. */
export function placeHover(spec: MapSpec, index: number): HoverContent {
  const place = spec.places[index]!
  const rows: HoverContent['rows'] = []
  if (place.note) rows.push({ label: place.note })
  rows.push({ label: 'At', value: formatCoordinates(place.lat, place.lon) })
  spec.routes.forEach((route, r) => {
    route.stops.forEach((stop, i) => {
      if (stop !== index) return
      const color = `var(--tk-chart-${(r % ROUTE_COLORS) + 1})`
      const before = route.stops[i - 1]
      const after = route.stops[i + 1]
      if (before !== undefined) rows.push({ label: `From ${spec.places[before]!.name}`, value: formatKm(distanceKm(spec.places[before]!, place)), color })
      if (after !== undefined) rows.push({ label: `To ${spec.places[after]!.name}`, value: formatKm(distanceKm(place, spec.places[after]!)), color })
    })
  })
  return { title: place.name, rows }
}

export function routeHover(spec: MapSpec, r: number): HoverContent {
  const route = spec.routes[r]!
  const rows: HoverContent['rows'] = [
    { label: 'Stops', value: String(route.stops.length) },
    { label: 'Length', value: formatKm(routeKm(spec, route)), color: `var(--tk-chart-${(r % ROUTE_COLORS) + 1})` },
  ]
  if (route.note) rows.push({ label: route.note })
  return { title: route.name || route.stops.map((s) => spec.places[s]!.name).join(' → '), rows }
}

/** How far a point is from a line segment, in pixels. */
function segmentDistance(p: { left: number; top: number }, a: { left: number; top: number }, b: { left: number; top: number }) {
  const dx = b.left - a.left
  const dy = b.top - a.top
  const t = dx || dy ? Math.max(0, Math.min(1, ((p.left - a.left) * dx + (p.top - a.top) * dy) / (dx * dx + dy * dy))) : 0
  return Math.hypot(p.left - (a.left + t * dx), p.top - (a.top + t * dy))
}

export function drawMap(host: HTMLElement, block: BuiltInContext) {
  const spec = parseMap(block.source)
  const points: Point[] = spec.places.map((p) => project(p.lat, p.lon))
  const address = mapTiles.address()
  const site = tileSite(address)
  const cleanups: (() => void)[] = []

  let width = 0
  let height = 0
  let view: MapView = { zoom: 1, x: 0.5, y: 0.5 }
  let fitted = false
  /** Tiles may load: pressed for this card, or always allowed. */
  let loading = mapTiles.always()
  /** Narrow, and the user asked to see the map anyway. */
  let shown = false
  let active = -1
  let problem = ''
  let listNeeded: boolean | null = null
  let gone = false

  const root = el('div', { class: 'tkb-map' })
  const tiles = el('div', { class: 'tkb-map-tiles' })
  const marks = svg('svg', { class: 'tkb-map-marks', 'aria-hidden': 'true' })
  const frame = el('div', {
    class: 'tkb-map-frame',
    tabindex: 0,
    role: 'application',
    'aria-roledescription': 'map',
    'aria-label': `Map of ${spec.places.length === 1 ? 'one place' : `${spec.places.length} places`}. Arrow keys move it, plus and minus zoom, 0 shows every place, and the brackets step through the places.`,
  })
  const said = el('div', { class: 'tkb-map-said', 'aria-live': 'polite' })
  const status = el('div', { class: 'tkb-map-status', role: 'status' })

  // Zoom and fit buttons, over the map's corner.
  const button = (text: string, label: string, act: () => void) => {
    const b = el('button', { type: 'button', class: 'tkb-map-button', title: label, 'aria-label': label }, text)
    b.addEventListener('click', act)
    return b
  }
  const zoomIn = button('+', 'Zoom in', () => setView(zoomAt(view, view.zoom + 1, width, height)))
  const zoomOut = button('−', 'Zoom out', () => setView(zoomAt(view, view.zoom - 1, width, height)))
  const controls = el('div', { class: 'tkb-map-controls' }, zoomIn, zoomOut, button('⤢', 'Show every place', () => fit()))

  // The attribution the tile policy requires, always on the map.
  const credit = el('button', { type: 'button', class: 'tkb-map-credit', title: 'Map data from OpenStreetMap, under the Open Database License' }, '© OpenStreetMap contributors')
  credit.addEventListener('click', () => void openWebLink(COPYRIGHT))

  // Asked before any tile loads.
  const load = el('button', { type: 'button', class: 'tk-button primary' }, 'Load map')
  load.addEventListener('click', () => allow())
  const always = el('button', { type: 'button', class: 'tk-button', title: `Load map tiles from ${site} without asking from now on. Change it in Settings > Chat.` }, 'Always')
  always.addEventListener('click', () => {
    mapTiles.allowAlways()
    allow()
  })
  const gate = el(
    'div',
    { class: 'tkb-map-gate' },
    el('span', {}, `Map tiles come from ${site}, which then sees the area shown.`),
    el('span', { class: 'tkb-map-gate-buttons' }, load, always),
  )

  frame.append(tiles, marks, controls, credit, gate)

  // The plain list: the whole map in words, and the way to it from the keyboard.
  const list = el('ol', { class: 'tkb-map-list' })
  spec.places.forEach((place, i) => {
    const name = el('button', { type: 'button', class: 'tkb-map-name' }, place.name)
    name.addEventListener('click', () => pick(i, true))
    const item = el('li', {}, el('i', { class: 'tkb-map-dot' }), el('div', {}, name, el('small', {}, formatCoordinates(place.lat, place.lon))))
    if (place.note) item.lastElementChild!.append(el('p', {}, place.note))
    list.append(item)
  })
  const routeList = el(
    'ul',
    { class: 'tkb-map-routes' },
    ...spec.routes.map((route, r) => {
      const stops = route.stops.map((s) => spec.places[s]!.name).join(' → ')
      const line = el('li', {}, el('i', { class: 'tkb-map-swatch', style: `background: var(--tk-chart-${(r % ROUTE_COLORS) + 1})` }), el('span', {}, route.name ? `${route.name}: ${stops}` : stops), el('small', {}, formatKm(routeKm(spec, route))))
      if (route.note) line.append(el('p', {}, route.note))
      return line
    }),
  )
  const count = spec.places.length === 1 ? '1 place' : `${spec.places.length} places`
  const routeCount = spec.routes.length ? `, ${spec.routes.length === 1 ? '1 route' : `${spec.routes.length} routes`}` : ''
  const places = el('details', { class: 'tkb-map-places' }, el('summary', {}, `Places (${count}${routeCount})`), list)
  if (spec.routes.length) places.append(routeList)

  const showMap = el('button', { type: 'button', class: 'tk-button tkb-map-show' }, 'Show map')
  showMap.addEventListener('click', () => {
    shown = !shown
    layout()
  })

  root.append(frame, status, said, showMap, places)
  host.append(root)

  function allow() {
    loading = true
    layout()
  }

  function setView(next: MapView) {
    view = next
    draw()
  }

  function fit() {
    view = fitView(points, width, height, { zoom: spec.zoom, most: 16, pad: 36 })
    draw()
  }

  /** Width changed, or what is shown did: lay out again, then draw. */
  function layout() {
    const narrow = width < NARROW
    const mapOn = !narrow || shown
    frame.hidden = !mapOn
    showMap.hidden = !narrow
    showMap.textContent = shown ? 'Hide map' : 'Show map'
    gate.hidden = loading
    // The list stands in for the map when there's no map to read. Set only when that changes,
    // so opening or closing it by hand sticks.
    const needed = !mapOn || !loading || !!problem
    if (needed !== listNeeded) places.open = listNeeded = needed
    const grow = Number(host.dataset.grow) || 0
    height = Math.round(Math.max(200, Math.min(440, width * 0.62)) + grow)
    frame.style.height = `${height}px`
    if (!fitted && width) {
      fitted = true
      fit()
    } else draw()
  }

  // Tiles on screen by "z/x/y", so moving the map moves them instead of making new ones.
  const drawn = new Map<string, HTMLImageElement>()

  function drawTiles() {
    if (!loading || frame.hidden) {
      for (const img of drawn.values()) img.remove()
      drawn.clear()
      return
    }
    const want = visibleTiles(view, width, height)
    const ids = new Set(want.map((t) => `${t.z}/${t.x}/${t.y}`))
    for (const [id, img] of drawn) {
      if (!ids.has(id)) {
        img.remove()
        drawn.delete(id)
      }
    }
    for (const tile of want) {
      const id = `${tile.z}/${tile.x}/${tile.y}`
      let img = drawn.get(id)
      if (!img) {
        const made = el('img', { class: 'tkb-map-tile', alt: '', draggable: 'false' })
        img = made
        drawn.set(id, made)
        tiles.append(made)
        loadTile(address, tile.z, tile.x, tile.y, () => !gone && drawn.get(id) === made).then(
          (url) => {
            if (drawn.get(id) !== made) return
            made.src = url
            made.classList.add('tkb-map-loaded')
          },
          (e: unknown) => {
            if (gone || e instanceof TileSkipped || drawn.get(id) !== made) return
            const why = e instanceof Error ? e.message : String(e)
            if (problem) return
            problem = `Map tiles couldn't load: ${why}`
            status.textContent = problem
            places.open = listNeeded = true
          },
        )
      }
      img.style.transform = `translate(${tile.left}px, ${tile.top}px)`
    }
  }

  /** Where each place is on screen now. */
  const spots = () => points.map((p) => toScreen(view, width, height, p))

  function drawMarks() {
    marks.setAttribute('width', String(width))
    marks.setAttribute('height', String(height))
    marks.setAttribute('viewBox', `0 0 ${width} ${height}`)
    const at = spots()
    const kids: SVGElement[] = []
    // Without tiles, a faint grid of where they would be, so moving the map can be seen.
    if (!loading) {
      const step = 256
      const origin = toScreen(view, width, height, { x: 0, y: 0 })
      const lines: string[] = []
      for (let x = ((origin.left % step) + step) % step; x < width; x += step) lines.push(`M${x.toFixed(1)} 0V${height}`)
      for (let y = ((origin.top % step) + step) % step; y < height; y += step) lines.push(`M0 ${y.toFixed(1)}H${width}`)
      kids.push(svg('path', { class: 'tkb-map-grid', d: lines.join('') }))
    }
    spec.routes.forEach((route, r) => {
      const d = route.stops.map((s, i) => `${i ? 'L' : 'M'}${at[s]!.left.toFixed(1)} ${at[s]!.top.toFixed(1)}`).join('')
      kids.push(svg('path', { class: 'tkb-map-route-under', d }))
      kids.push(svg('path', { class: 'tkb-map-route', d, style: `stroke: var(--tk-chart-${(r % ROUTE_COLORS) + 1})` }))
    })
    const labels: { left: number; right: number; top: number; bottom: number }[] = []
    const showLabels = spec.places.length <= LABELS && width >= 360
    at.forEach((spot, i) => {
      if (spot.left < -NEAR || spot.top < -NEAR || spot.left > width + NEAR || spot.top > height + NEAR) return
      const on = i === active
      kids.push(svg('circle', { class: `tkb-map-marker${on ? ' tkb-on' : ''}`, cx: spot.left.toFixed(1), cy: spot.top.toFixed(1), r: on ? 7 : 5 }))
      if (!showLabels && !on) return
      // A label only where it doesn't cover another; the list and hover card have them all.
      const text = clipText(spec.places[i]!.name, 140)
      const box = { left: spot.left + 9, right: spot.left + 9 + text.length * 6.6, top: spot.top - 8, bottom: spot.top + 8 }
      if (!on && (box.right > width || labels.some((b) => b.left < box.right && box.left < b.right && b.top < box.bottom && box.top < b.bottom))) return
      labels.push(box)
      kids.push(svg('text', { class: `tkb-map-label${on ? ' tkb-on' : ''}`, x: box.left.toFixed(1), y: (spot.top + 4).toFixed(1) }, text))
    })
    marks.replaceChildren(...kids)
    list.querySelectorAll('li').forEach((li, i) => li.classList.toggle('tkb-on', i === active))
  }

  function draw() {
    if (gone || !width) return
    zoomIn.disabled = view.zoom >= MAX_ZOOM
    zoomOut.disabled = view.zoom <= 0
    drawTiles()
    drawMarks()
  }

  /** Make a place the one picked: keep it in sight, and say what it is. */
  function pick(i: number, fromList = false) {
    active = i
    const spot = toScreen(view, width, height, points[i]!)
    if (spot.left < 24 || spot.top < 24 || spot.left > width - 24 || spot.top > height - 24) view = { ...view, x: points[i]!.x, y: points[i]!.y }
    draw()
    const place = spec.places[i]!
    said.textContent = `${place.name}${place.note ? `, ${place.note}` : ''}. ${formatCoordinates(place.lat, place.lon)}.`
    if (frame.hidden) return block.hoverCard.hide()
    const box = frame.getBoundingClientRect()
    const at = toScreen(view, width, height, points[i]!)
    block.hoverCard.show({ x: box.left + at.left, y: box.top + at.top }, placeHover(spec, i))
    if (!fromList) frame.focus()
  }

  // Hovering: the nearest place within reach, or else a route passing under the pointer.
  frame.addEventListener('pointermove', (e) => {
    if (dragging) return
    const box = frame.getBoundingClientRect()
    const p = { left: e.clientX - box.left, top: e.clientY - box.top }
    const at = spots()
    let best = -1
    let near = NEAR
    at.forEach((s, i) => {
      const d = Math.hypot(s.left - p.left, s.top - p.top)
      if (d < near) [best, near] = [i, d]
    })
    if (best >= 0) return block.hoverCard.show({ x: e.clientX, y: e.clientY }, placeHover(spec, best))
    const route = spec.routes.findIndex((r) => r.stops.slice(1).some((s, i) => segmentDistance(p, at[r.stops[i]!]!, at[s]!) < 6))
    if (route >= 0) return block.hoverCard.show({ x: e.clientX, y: e.clientY }, routeHover(spec, route))
    block.hoverCard.hide()
  })
  frame.addEventListener('pointerleave', () => block.hoverCard.hide())

  // Dragging moves the map. Buttons over it keep their clicks.
  let dragging: { x: number; y: number; id: number } | null = null
  frame.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || (e.target as Element).closest('button')) return
    dragging = { x: e.clientX, y: e.clientY, id: e.pointerId }
    frame.setPointerCapture(e.pointerId)
    frame.classList.add('tkb-map-dragging')
    block.hoverCard.hide()
  })
  frame.addEventListener('pointermove', (e) => {
    if (!dragging || e.pointerId !== dragging.id) return
    view = panBy(view, dragging.x - e.clientX, dragging.y - e.clientY)
    dragging = { ...dragging, x: e.clientX, y: e.clientY }
    draw()
  })
  const stopDrag = () => {
    dragging = null
    frame.classList.remove('tkb-map-dragging')
  }
  frame.addEventListener('pointerup', stopDrag)
  frame.addEventListener('pointercancel', stopDrag)

  // Zooming at the pointer: a double click, or the wheel with Ctrl held (the wheel alone
  // scrolls the chat, as it does everywhere else).
  const pointAt = (e: MouseEvent) => {
    const box = frame.getBoundingClientRect()
    return [e.clientX - box.left, e.clientY - box.top] as const
  }
  frame.addEventListener('dblclick', (e) => {
    if ((e.target as Element).closest('button')) return
    setView(zoomAt(view, view.zoom + (e.shiftKey ? -1 : 1), width, height, ...pointAt(e)))
  })
  frame.addEventListener(
    'wheel',
    (e) => {
      if (!(e.ctrlKey || e.metaKey) || !e.deltaY) return
      e.preventDefault()
      setView(zoomAt(view, view.zoom + (e.deltaY < 0 ? 1 : -1), width, height, ...pointAt(e)))
    },
    { passive: false },
  )

  frame.addEventListener('keydown', (e) => {
    if (e.target !== frame || e.altKey || e.ctrlKey || e.metaKey) return
    const step = e.shiftKey ? STEP * 3 : STEP
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
    const move = moves[e.key]
    if (move) setView(panBy(view, ...move))
    else if (e.key === '+' || e.key === '=') setView(zoomAt(view, view.zoom + 1, width, height))
    else if (e.key === '-' || e.key === '_') setView(zoomAt(view, view.zoom - 1, width, height))
    else if (e.key === '0' || e.key === 'Home') fit()
    else if (e.key === ']' || e.key === '[') pick((active + (e.key === ']' ? 1 : spec.places.length - (active < 0 ? 0 : 1))) % spec.places.length)
    else if (e.key === 'Escape' && active >= 0) {
      active = -1
      block.hoverCard.hide()
      draw()
    } else return
    e.preventDefault()
  })
  frame.addEventListener('blur', () => block.hoverCard.hide())

  // The card's own width decides the layout, not the window's.
  const measure = () => {
    const next = Math.floor(root.clientWidth || host.clientWidth)
    if (!next || next === width) return
    width = next
    layout()
  }
  const observer = new ResizeObserver(measure)
  observer.observe(root)
  // A dashboard can ask for the card taller.
  host.dataset.grows = ''
  host.addEventListener(GROW, layout)
  cleanups.push(() => observer.disconnect(), () => host.removeEventListener(GROW, layout))
  width = Math.floor(root.clientWidth || host.clientWidth) || 0
  if (width) layout()
  else {
    // Not on screen yet: show the list until it is measured.
    frame.hidden = true
    places.open = true
  }

  return () => {
    gone = true
    for (const cleanup of cleanups) cleanup()
    block.hoverCard.hide()
  }
}
