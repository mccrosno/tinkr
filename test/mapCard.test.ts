import { describe, expect, test } from 'bun:test'
import {
  checkTileAddress,
  DEFAULT_TILE_ADDRESS,
  distanceKm,
  fillTileAddress,
  fitView,
  formatCoordinates,
  fromScreen,
  MAP_LIMITS,
  panBy,
  parseCoordinates,
  parseMap,
  project,
  routeKm,
  tileSite,
  toScreen,
  unproject,
  visibleTiles,
  zoomAt,
} from '../src/chat/blocks/mapModel'

const TRIP = `Paris | 48.8566, 2.3522 | Capital
Lyon | 45.7640° N, 4.8357° E
Marseille | 43.2965, 5.3698 | Old port | and the sea
route By train: Paris -> Lyon -> marseille | about 3 hours
route: Marseille → Paris`

describe('map format', () => {
  test('reads places, notes and routes', () => {
    const spec = parseMap(TRIP)
    expect(spec.places.map((p) => p.name)).toEqual(['Paris', 'Lyon', 'Marseille'])
    expect(spec.places[0]).toEqual({ name: 'Paris', lat: 48.8566, lon: 2.3522, note: 'Capital' })
    expect(spec.places[2]!.note).toBe('Old port | and the sea')
    expect(spec.routes).toEqual([
      { name: 'By train', stops: [0, 1, 2], note: 'about 3 hours' },
      { name: '', stops: [2, 0], note: '' },
    ])
    expect(spec.zoom).toBeNull()
  })

  test('a route may come before its places, and zoom can be set', () => {
    const spec = parseMap('route: A -> B\nzoom: 9\nA | 1, 2\nB | 3, 4')
    expect(spec.routes[0]!.stops).toEqual([0, 1])
    expect(spec.zoom).toBe(9)
  })

  test('a place named Route is still a place', () => {
    expect(parseMap('Route 66 Diner | 35.0, -97.0').places[0]!.name).toBe('Route 66 Diner')
  })

  test('reads coordinates in the usual spellings', () => {
    expect(parseCoordinates('-33.8688, 151.2093')).toEqual({ lat: -33.8688, lon: 151.2093 })
    expect(parseCoordinates('33.8688° S, 151.2093° E')).toEqual({ lat: -33.8688, lon: 151.2093 })
    expect(parseCoordinates('74.0060 W, 40.7128 N')).toEqual({ lat: 40.7128, lon: -74.006 })
    expect(parseCoordinates(' 0 , 0 ')).toEqual({ lat: 0, lon: 0 })
  })

  test('says what is wrong, and on which line', () => {
    const fails = (source: string, message: RegExp) => expect(() => parseMap(source)).toThrow(message)
    fails('', /at least one place/)
    fails('Paris', /Line 1: .*needs a name and a place/)
    fails('A | 1, 2\nParis | 48.8', /Line 2: .*isn't a latitude and longitude/)
    fails('Paris | 91, 2', /latitude .* between -90 and 90/)
    fails('Paris | 45, 181', /longitude .* between -180 and 180/)
    fails('Paris | 45 E, 2 E', /north and south/)
    fails('Paris | -45 S, 2', /isn't a latitude/)
    fails(' | 1, 2', /no name/)
    fails('A | 1, 2\na | 3, 4', /Line 2: there is already a place called "a"/)
    fails('A | 1, 2\nroute: A -> Nowhere', /Line 2: there is no place called "Nowhere"/)
    fails('A | 1, 2\nroute: A', /two or more places/)
    fails('A | 1, 2\nroute: A -> -> A', /two or more places/)
    fails('zoom: 30\nA | 1, 2', /zoom must be a whole number/)
    fails('zoom: 2.5\nA | 1, 2', /zoom must be a whole number/)
  })

  test('keeps to its limits', () => {
    const many = Array.from({ length: MAP_LIMITS.places + 1 }, (_, i) => `P${i} | 1, 2`).join('\n')
    expect(() => parseMap(many)).toThrow(/at most 500 places/)
    expect(() => parseMap(`${'x'.repeat(121)} | 1, 2`)).toThrow(/at most 120 characters/)
  })
})

describe('projection', () => {
  test('the corners and middle of the world', () => {
    expect(project(0, 0)).toEqual({ x: 0.5, y: 0.5 })
    expect(project(0, -180).x).toBe(0)
    expect(project(90, 0).y).toBeCloseTo(0, 6)
    expect(project(-90, 0).y).toBeCloseTo(1, 6)
  })

  test('there and back again', () => {
    for (const [lat, lon] of [[48.8566, 2.3522], [-33.8688, 151.2093], [64.1466, -21.9426]] as const) {
      const back = unproject(project(lat, lon))
      expect(back.lat).toBeCloseTo(lat, 9)
      expect(back.lon).toBeCloseTo(lon, 9)
    }
  })

  test('screen and world points match up', () => {
    const view = { zoom: 5, x: 0.51, y: 0.33 }
    const point = { x: 0.52, y: 0.34 }
    const at = toScreen(view, 400, 300, point)
    const back = fromScreen(view, 400, 300, at.left, at.top)
    expect(back.x).toBeCloseTo(point.x, 12)
    expect(back.y).toBeCloseTo(point.y, 12)
    expect(toScreen(view, 400, 300, view)).toEqual({ left: 200, top: 150 })
  })

  test('zooming keeps the point under the pointer still', () => {
    const view = { zoom: 6, x: 0.5, y: 0.3 }
    const before = fromScreen(view, 500, 300, 120, 80)
    const next = zoomAt(view, 7, 500, 300, 120, 80)
    expect(next.zoom).toBe(7)
    const after = fromScreen(next, 500, 300, 120, 80)
    expect(after.x).toBeCloseTo(before.x, 12)
    expect(after.y).toBeCloseTo(before.y, 12)
    expect(zoomAt(view, 40, 500, 300).zoom).toBe(19)
    expect(zoomAt(view, -3, 500, 300).zoom).toBe(0)
  })

  test('panning stays on the world', () => {
    expect(panBy({ zoom: 0, x: 0.5, y: 0.5 }, -10000, 10000)).toEqual({ zoom: 0, x: 0, y: 1 })
    const moved = panBy({ zoom: 2, x: 0.5, y: 0.5 }, 256, 0)
    expect(moved.x).toBeCloseTo(0.75, 12)
  })
})

describe('fitting and tiles', () => {
  const spec = parseMap(TRIP)
  const points = spec.places.map((p) => project(p.lat, p.lon))

  test('fits every place in sight at 250px, 400px and full width', () => {
    for (const width of [250, 400, 760]) {
      const height = Math.round(Math.max(200, Math.min(440, width * 0.62)))
      const view = fitView(points, width, height, { pad: 36 })
      for (const p of points) {
        const at = toScreen(view, width, height, p)
        expect(at.left).toBeGreaterThanOrEqual(0)
        expect(at.left).toBeLessThanOrEqual(width)
        expect(at.top).toBeGreaterThanOrEqual(0)
        expect(at.top).toBeLessThanOrEqual(height)
      }
      // And not further out than needed.
      const closer = { ...view, zoom: view.zoom + 1 }
      expect(points.every((p) => {
        const at = toScreen(closer, width, height, p)
        return at.left >= 36 && at.left <= width - 36 && at.top >= 36 && at.top <= height - 36
      })).toBe(false)
    }
  })

  test('one place, or a zoom line', () => {
    expect(fitView([project(10, 10)], 400, 300).zoom).toBe(16)
    expect(fitView(points, 400, 300, { zoom: 3 }).zoom).toBe(3)
    expect(fitView([], 400, 300)).toEqual({ zoom: 1, x: 0.5, y: 0.5 })
  })

  test('asks only for the tiles in sight', () => {
    const tiles = visibleTiles({ zoom: 0, x: 0.5, y: 0.5 }, 256, 256)
    expect(tiles).toEqual([{ z: 0, x: 0, y: 0, left: 0, top: 0 }])
    const view = { zoom: 10, x: 0.5, y: 0.5 }
    const some = visibleTiles(view, 400, 300)
    // 400 × 300 straddling tile edges: at most 3 × 3.
    expect(some.length).toBeLessThanOrEqual(9)
    for (const t of some) {
      expect(t.left).toBeLessThan(400)
      expect(t.left + 256).toBeGreaterThan(0)
      expect(t.top).toBeLessThan(300)
      expect(t.top + 256).toBeGreaterThan(0)
    }
    // Nothing past the edges of the world.
    for (const t of visibleTiles({ zoom: 1, x: 0, y: 0 }, 800, 800)) {
      expect(t.x).toBeGreaterThanOrEqual(0)
      expect(t.y).toBeGreaterThanOrEqual(0)
      expect(t.x).toBeLessThan(2)
      expect(t.y).toBeLessThan(2)
    }
  })
})

describe('distances and words', () => {
  test('distances along the ground', () => {
    const spec = parseMap(TRIP)
    expect(distanceKm(spec.places[0]!, spec.places[1]!)).toBeCloseTo(392, -1)
    expect(routeKm(spec, spec.routes[0]!)).toBeGreaterThan(600)
    expect(formatCoordinates(-33.8688, 151.2093)).toBe('33.8688° S, 151.2093° E')
  })
})

describe('tile address', () => {
  test('the default is fine and fills in', () => {
    expect(checkTileAddress(DEFAULT_TILE_ADDRESS)).toBeNull()
    expect(fillTileAddress(DEFAULT_TILE_ADDRESS, 3, 4, 5)).toBe('https://tile.openstreetmap.org/3/4/5.png')
    expect(tileSite(DEFAULT_TILE_ADDRESS)).toBe('tile.openstreetmap.org')
  })

  test('refuses what the native side would', () => {
    for (const bad of [
      'http://tile.openstreetmap.org/{z}/{x}/{y}.png',
      'https://tile.openstreetmap.org/{z}/{x}.png',
      'https://tile.openstreetmap.org/{z}/{x}/{y}/{z}.png',
      'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      'https://u:p@tile.example.com/{z}/{x}/{y}.png',
      'https://tile.example.com:8080/{z}/{x}/{y}.png',
      'javascript:{z}{x}{y}',
      'not an address {z}{x}{y}',
    ]) {
      expect(checkTileAddress(bad)).not.toBeNull()
    }
  })
})
