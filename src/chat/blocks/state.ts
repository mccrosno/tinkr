// What the user changed in a block (ticked boxes, slider positions), kept so it's still
// there after the chat is reopened. Keyed by the block's own text, since that's what stays
// the same between a live reply and its transcript; the oldest are forgotten.

const KEY = 'tk.replyBlocks'
const KEPT = 200

type Store = Pick<Storage, 'getItem' | 'setItem'>

function hash(text: string) {
  // FNV-1a: short and stable. Nothing depends on it being hard to collide with.
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return `${(h >>> 0).toString(36)}.${text.length}`
}

function read(store: Store): [string, unknown][] {
  try {
    const saved: unknown = JSON.parse(store.getItem(KEY) ?? '[]')
    return Array.isArray(saved) ? (saved as [string, unknown][]) : []
  } catch {
    return []
  }
}

export function blockState(name: string, source: string, store: Store | undefined = globalThis.localStorage) {
  const id = `${name}:${hash(source)}`
  return {
    get: (): unknown => (store ? (read(store).find(([k]) => k === id)?.[1] ?? null) : null),
    set(value: unknown) {
      if (!store) return
      const rest = read(store).filter(([k]) => k !== id)
      try {
        store.setItem(KEY, JSON.stringify([...rest, [id, value]].slice(-KEPT)))
      } catch {
        // Full, or the value can't be saved: it lasts until the block is redrawn.
      }
    },
  }
}
