// Map tiles for the `map` card: where they come from, whether they load without a press,
// and getting them from Tinkr's native side (src-tauri/src/map_tiles.rs), which checks the
// address, fetches by OpenStreetMap's rules and keeps them on disk.
//
// Both settings live in settings.json and change only from Settings > Chat or the card's own
// buttons. Neither is in the settings Claude's tools can change: whoever could set the
// address could have every map send where the user looks to a site of their choosing.

import { invoke } from '@tauri-apps/api/core'
import { checkTileAddress, DEFAULT_TILE_ADDRESS } from '../chat/blocks/mapModel'
import { useSettings } from '../stores/settings'

const ADDRESS = 'chat.mapTileAddress'
/** The address the user said maps may load from without asking. A new address asks again. */
const ALWAYS = 'chat.mapTilesAlways'
const TYPES = ['image/png', 'image/jpeg', 'image/webp']
/** Asked of the native side at once; it lets two reach the network at a time. */
const RUNNING = 4
const KEPT = 400

export const mapTiles = {
  address(): string {
    const saved = useSettings().appValue<unknown>(ADDRESS, '')
    return typeof saved === 'string' && saved && !checkTileAddress(saved) ? saved : DEFAULT_TILE_ADDRESS
  },
  /** Throws why an address can't be used. Undefined goes back to OpenStreetMap's. */
  setAddress(address: string | undefined) {
    const next = address?.trim()
    if (next) {
      const why = checkTileAddress(next)
      if (why) throw new Error(why)
    }
    useSettings().setAppValue(ADDRESS, next && next !== DEFAULT_TILE_ADDRESS ? next : undefined)
  },
  always: () => useSettings().appValue<unknown>(ALWAYS, '') === mapTiles.address(),
  allowAlways: () => useSettings().setAppValue(ALWAYS, mapTiles.address()),
  stopAlways: () => useSettings().setAppValue(ALWAYS, undefined),
}

/** Thrown for a tile no card wanted any more by the time its turn came. */
export class TileSkipped extends Error {}

interface Job {
  address: string
  z: number
  x: number
  y: number
  wanted: (() => boolean)[]
  done: { resolve: (url: string) => void; reject: (e: unknown) => void }[]
}

// Picture addresses (blob: URLs) of tiles already fetched, oldest first.
const kept = new Map<string, string>()
const queue: Job[] = []
const waiting = new Map<string, Job>()
let running = 0

function keep(id: string, url: string) {
  kept.set(id, url)
  while (kept.size > KEPT) {
    const [oldest, old] = kept.entries().next().value!
    kept.delete(oldest)
    URL.revokeObjectURL(old)
  }
}

function next() {
  while (running < RUNNING && queue.length) {
    // Newest first: what is on screen now matters more than where a drag passed through.
    const job = queue.pop()!
    const id = `${job.address}\n${job.z}/${job.x}/${job.y}`
    if (!job.wanted.some((w) => w())) {
      waiting.delete(id)
      for (const d of job.done) d.reject(new TileSkipped())
      continue
    }
    running++
    invoke<ArrayBuffer>('map_tile', { address: job.address, z: job.z, x: job.x, y: job.y })
      .then((buffer) => {
        const bytes = new Uint8Array(buffer)
        const type = TYPES[bytes[0]!]
        if (!type) throw new Error("the tile server didn't send a picture")
        const url = URL.createObjectURL(new Blob([bytes.slice(1)], { type }))
        keep(id, url)
        for (const d of job.done) d.resolve(url)
      })
      .catch((e: unknown) => {
        for (const d of job.done) d.reject(e)
      })
      .finally(() => {
        waiting.delete(id)
        running--
        next()
      })
  }
}

/**
 * One tile's picture address. `wanted` is asked when its turn comes, so tiles a drag has
 * already passed are never fetched.
 */
export function loadTile(address: string, z: number, x: number, y: number, wanted: () => boolean): Promise<string> {
  const id = `${address}\n${z}/${x}/${y}`
  const known = kept.get(id)
  if (known) {
    // Seen again: move it to the newest end.
    kept.delete(id)
    kept.set(id, known)
    return Promise.resolve(known)
  }
  return new Promise((resolve, reject) => {
    const job = waiting.get(id)
    if (job) {
      job.wanted.push(wanted)
      job.done.push({ resolve, reject })
      return
    }
    const fresh: Job = { address, z, x, y, wanted: [wanted], done: [{ resolve, reject }] }
    waiting.set(id, fresh)
    queue.push(fresh)
    next()
  })
}
