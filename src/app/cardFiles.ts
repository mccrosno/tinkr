// What cards keep in the config folder: what the user changed in them (card-state.json) and
// the cards pinned to panels (pinned-cards.json). Read once at startup, kept in memory so a
// card can read it while being drawn, and written back after changes.

export interface TextFiles {
  readText(path: string): Promise<string>
  writeText(path: string, text: string): Promise<void>
}

/** A text kept in a file: `get` is what's in memory, `set` writes it back a moment later. */
export function keptText(wait = 300) {
  let text: string | null = null
  let target: { files: TextFiles; path: string } | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Set while nothing has been read, so that a late read can't undo a change. */
  let changed = false
  const listeners = new Set<() => void>()
  const write = () => {
    timer = undefined
    // A failed write loses nothing while Tinkr runs; the next change tries again.
    if (target && text !== null) void target.files.writeText(target.path, text).catch(() => {})
  }
  return {
    async open(files: TextFiles, path: string, fallback?: () => string | null) {
      target = { files, path }
      let read: string | null = null
      try {
        read = await files.readText(path)
      } catch {
        read = fallback?.() ?? null
      }
      if (!changed && read !== null) text = read
      else if (changed) write()
      for (const listener of listeners) listener()
    },
    get: () => text,
    set(value: string) {
      text = value
      changed = true
      clearTimeout(timer)
      timer = setTimeout(write, wait)
    },
    /** Hear when the file has been read. Returns how to stop. */
    onOpen(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

export const cardStateFile = keptText()
export const pinnedCardsFile = keptText()
