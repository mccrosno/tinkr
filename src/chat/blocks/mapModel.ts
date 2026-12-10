// The `map` card's text and geometry: places and routes read from the block, and the Web
// Mercator projection the tiles use. Pure, tested in test/mapCard.test.ts. Drawing is in
// mapCard.ts, and fetching tiles in ../../app/mapTiles.ts.
//
//   Paris | 48.8566, 2.3522 | Capital
//   Lyon | 45.76° N, 4.84° E
//   route By train: Paris -> Lyon | about 2 hours
//   zoom: 6

export interface MapPlace {
  name: string
  lat: number
  lon: number
  note: string
}

export interface MapRoute {
  name: string
  /** Indexes into the places, in order. */
  stops: number[]
  note: string
}

export interface MapSpec {
  places: MapPlace[]
  routes: MapRoute[]
  /** A `zoom:` line, or null to fit the places. */
  zoom: number | null
}

export const MAP_LIMITS = { places: 500, routes: 20, stops: 200, name: 120, note: 300, zoom: 19 }

/** The address tiles come from unless Settings says otherwise. */
export const DEFAULT_TILE_ADDRESS = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'

/** One half of a coordinate pair: a number, or a positive one with N, S, E or W. */
function coordinate(text: string): { value: number; side: string } | null {
  const found = /^([+-]?\d{1,3}(?:\.\d+)?)\s*°?\s*([NSEW])?$/i.exec(text.trim())
  if (!found) return null
  const value = Number(found[1])
  const side = (found[2] ?? '').toUpperCase()
  if (side && value < 0) return null
  return { value: side === 'S' || side === 'W' ? -value : value, side }
}

/** "48.85, 2.35", "48.85° N, 2.35° E" or "2.35 E, 48.85 N", as a latitude and longitude. */
export function parseCoordinates(text: string): { lat: number; lon: number } {
  const example = 'like 48.8566, 2.3522'
  const halves = text.split(',')
  if (halves.length !== 2) throw new Error(`"${text.trim()}" isn't a latitude and longitude, ${example}`)
  let a = coordinate(halves[0]!)
  let b = coordinate(halves[1]!)
  if (!a || !b) throw new Error(`"${text.trim()}" isn't a latitude and longitude, ${example}`)
  // Longitude first is allowed when the letters say so.
  if ('EW'.includes(a.side) && a.side && 'NS'.includes(b.side) && b.side) [a, b] = [b, a]
  if ((a.side && !'NS'.includes(a.side)) || (b.side && !'EW'.includes(b.side))) throw new Error(`"${text.trim()}" mixes up north and south with east and west`)
  if (Math.abs(a.value) > 90) throw new Error(`The latitude in "${text.trim()}" must be between -90 and 90`)
  if (Math.abs(b.value) > 180) throw new Error(`The longitude in "${text.trim()}" must be between -180 and 180`)
  return { lat: a.value, lon: b.value }
}

const key = (name: string) => name.trim().toLowerCase()

/** The block's text as places and routes. Throws a message naming the line on a mistake. */
export function parseMap(source: string): MapSpec {
  const places: MapPlace[] = []
  const routes: MapRoute[] = []
  const pending: { name: string; names: string[]; note: string; line: number }[] = []
  const byName = new Map<string, number>()
  let zoom: number | null = null

  source.split(/\r?\n/).forEach((raw, i) => {
    const text = raw.trim()
    if (!text) return
    const at = (message: string) => new Error(`Line ${i + 1}: ${message}`)
    const zoomLine = /^zoom\s*:\s*(.*)$/i.exec(text)
    if (zoomLine) {
      const value = Number(zoomLine[1])
      if (!Number.isInteger(value) || value < 0 || value > MAP_LIMITS.zoom) throw at(`zoom must be a whole number from 0 to ${MAP_LIMITS.zoom}`)
      zoom = value
      return
    }
    // "route: A -> B" or "route Name: A -> B | note". A place named "Route 66 | …" has no colon before its "|".
    const routeLine = /^route\b([^:|]*):(.*)$/i.exec(text)
    if (routeLine) {
      const [stopsText = '', ...noteParts] = routeLine[2]!.split('|')
      const names = stopsText.split(/\s*(?:->|→)\s*/).map((s) => s.trim())
      if (names.length < 2 || names.some((n) => !n)) throw at('a route names two or more places, like route: Paris -> Lyon')
      if (names.length > MAP_LIMITS.stops) throw at(`a route can have at most ${MAP_LIMITS.stops} stops`)
      if (pending.length >= MAP_LIMITS.routes) throw at(`a map can have at most ${MAP_LIMITS.routes} routes`)
      if (routeLine[1]!.trim().length > MAP_LIMITS.name) throw at(`a route name can be at most ${MAP_LIMITS.name} characters`)
      pending.push({ name: routeLine[1]!.trim(), names, note: noteParts.map((p) => p.trim()).join(' | '), line: i + 1 })
      return
    }
    const parts = text.split('|').map((p) => p.trim())
    if (parts.length < 2) throw at(`"${text}" needs a name and a place, like Paris | 48.8566, 2.3522 | a note`)
    const [name = '', where = '', ...rest] = parts
    if (!name) throw at('the place has no name')
    if (name.length > MAP_LIMITS.name) throw at(`a place name can be at most ${MAP_LIMITS.name} characters`)
    if (byName.has(key(name))) throw at(`there is already a place called "${name}"`)
    if (places.length >= MAP_LIMITS.places) throw at(`a map can have at most ${MAP_LIMITS.places} places`)
    let spot
    try {
      spot = parseCoordinates(where)
    } catch (e) {
      throw at((e as Error).message)
    }
    byName.set(key(name), places.length)
    places.push({ name, ...spot, note: rest.join(' | ').trim().slice(0, MAP_LIMITS.note) })
  })

  // Routes are matched after reading every place, so they can be written first.
  for (const route of pending) {
    const stops = route.names.map((name) => {
      const found = byName.get(key(name))
      if (found === undefined) throw new Error(`Line ${route.line}: there is no place called "${name}" (write it as name | latitude, longitude first)`)
      return found
    })
    routes.push({ name: route.name, stops, note: route.note })
  }
  if (!places.length) throw new Error('A map needs at least one place, like Paris | 48.8566, 2.3522')
  return { places, routes, zoom }
}

// Web Mercator, as the tiles are drawn: the world is a square from 0 to 1 on each side,
// north-west at (0, 0). At zoom z it is 256 × 2^z pixels across.

export const TILE = 256
export const MAX_LAT = 85.0511287798
export const MAX_ZOOM = MAP_LIMITS.zoom

export interface Point {
  x: number
  y: number
}

/** A view of the map: its zoom, and the world point at its middle. */
export interface MapView extends Point {
  zoom: number
}

export function project(lat: number, lon: number): Point {
  const clamped = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat))
  const sin = Math.sin((clamped * Math.PI) / 180)
  return { x: (lon + 180) / 360, y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI) }
}

export function unproject(point: Point): { lat: number; lon: number } {
  const lon = point.x * 360 - 180
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * point.y))) * 180) / Math.PI
  return { lat, lon }
}

const scale = (zoom: number) => TILE * 2 ** zoom

/** Where a world point is drawn in a box `width` × `height` showing `view`. */
export function toScreen(view: MapView, width: number, height: number, point: Point): { left: number; top: number } {
  const s = scale(view.zoom)
  return { left: (point.x - view.x) * s + width / 2, top: (point.y - view.y) * s + height / 2 }
}

export function fromScreen(view: MapView, width: number, height: number, left: number, top: number): Point {
  const s = scale(view.zoom)
  return { x: view.x + (left - width / 2) / s, y: view.y + (top - height / 2) / s }
}

/** Keep the middle on the world, so the map can't be dragged off into nothing. */
export function clampView(view: MapView): MapView {
  const zoom = Math.max(0, Math.min(MAX_ZOOM, Math.round(view.zoom)))
  return { zoom, x: Math.max(0, Math.min(1, view.x)), y: Math.max(0, Math.min(1, view.y)) }
}

/** The view moved by a number of pixels (a drag moves the map the other way). */
export function panBy(view: MapView, dx: number, dy: number): MapView {
  const s = scale(view.zoom)
  return clampView({ ...view, x: view.x + dx / s, y: view.y + dy / s })
}

/** The view at another zoom, keeping the point at `left`, `top` where it is on screen. */
export function zoomAt(view: MapView, zoom: number, width: number, height: number, left = width / 2, top = height / 2): MapView {
  const next = Math.max(0, Math.min(MAX_ZOOM, Math.round(zoom)))
  const held = fromScreen(view, width, height, left, top)
  const s = scale(next)
  return clampView({ zoom: next, x: held.x - (left - width / 2) / s, y: held.y - (top - height / 2) / s })
}

/**
 * The closest whole zoom that shows every point with `pad` pixels to spare, no closer than
 * `most`. One point alone is shown at `most`.
 */
export function fitView(points: Point[], width: number, height: number, { pad = 32, most = 16, zoom = null as number | null } = {}): MapView {
  if (!points.length) return { zoom: 1, x: 0.5, y: 0.5 }
  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const middle = { x: (left + right) / 2, y: (top + bottom) / 2 }
  if (zoom !== null) return clampView({ zoom, ...middle })
  const roomX = Math.max(1, width - 2 * pad)
  const roomY = Math.max(1, height - 2 * pad)
  let fit = most
  while (fit > 0 && ((right - left) * scale(fit) > roomX || (bottom - top) * scale(fit) > roomY)) fit--
  return clampView({ zoom: fit, ...middle })
}

export interface TileSpot {
  z: number
  x: number
  y: number
  left: number
  top: number
}

/** The tiles that cover the box, and where each goes. Only those in sight: nothing ahead. */
export function visibleTiles(view: MapView, width: number, height: number): TileSpot[] {
  const count = 2 ** view.zoom
  const corner = fromScreen(view, width, height, 0, 0)
  const far = fromScreen(view, width, height, width, height)
  const first = { x: Math.max(0, Math.floor(corner.x * count)), y: Math.max(0, Math.floor(corner.y * count)) }
  const last = { x: Math.min(count - 1, Math.floor(far.x * count)), y: Math.min(count - 1, Math.floor(far.y * count)) }
  const tiles: TileSpot[] = []
  for (let y = first.y; y <= last.y; y++) {
    for (let x = first.x; x <= last.x; x++) {
      const at = toScreen(view, width, height, { x: x / count, y: y / count })
      tiles.push({ z: view.zoom, x, y, left: Math.round(at.left), top: Math.round(at.top) })
    }
  }
  return tiles
}

/** The distance along the ground between two places, in kilometres. */
export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const rad = Math.PI / 180
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)))
}

export const routeKm = (spec: MapSpec, route: MapRoute) => route.stops.slice(1).reduce((sum, stop, i) => sum + distanceKm(spec.places[route.stops[i]!]!, spec.places[stop]!), 0)

export function formatKm(km: number) {
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km).toLocaleString('en-US')} km`
}

export function formatCoordinates(lat: number, lon: number) {
  return `${Math.abs(lat).toFixed(4)}° ${lat < 0 ? 'S' : 'N'}, ${Math.abs(lon).toFixed(4)}° ${lon < 0 ? 'W' : 'E'}`
}

/**
 * Why a tile address can't be used, or null if it can. The same rules as `tile_url` in
 * src-tauri/src/map_tiles.rs, which checks again (and also checks the site's addresses).
 */
export function checkTileAddress(address: string): string | null {
  if (address.length > 500) return 'The address is too long'
  for (const part of ['{z}', '{x}', '{y}']) if (address.split(part).length !== 2) return `The address needs ${part} exactly once`
  const filled = fillTileAddress(address, 0, 0, 0)
  if (/[{}\s]/.test(filled)) return 'The address can only hold {z}, {x} and {y}'
  let url: URL
  try {
    url = new URL(filled)
  } catch {
    return "The address isn't a web address"
  }
  if (url.protocol !== 'https:') return 'The address must start with https://'
  if (url.username || url.password) return "The address can't hold a user name or password"
  if (url.port) return "The address can't name a port"
  return null
}

export const fillTileAddress = (address: string, z: number, x: number, y: number) => address.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))

/** The site an address loads from, for the question asked before loading. */
export function tileSite(address: string) {
  try {
    return new URL(fillTileAddress(address, 0, 0, 0)).host
  } catch {
    return address
  }
}
