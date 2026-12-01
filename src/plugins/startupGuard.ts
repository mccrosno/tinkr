// Notices a crash loop: if Tinkr twice in a row doesn't finish starting with plugins
// on, the next start is in safe mode, so a plugin that freezes the window can't lock the
// user out.
//
// Kept in its own small file, startup.json, and not in settings.json: the count must be
// on disk before any plugin runs (settings are saved after a pause, and not at all while
// the file can't be parsed).

/** After plugins have loaded, how long the window has to keep running to count as started. */
export const HEALTHY_AFTER_MS = 10_000
/** How many unfinished starts in a row turn safe mode on. */
export const MAX_UNFINISHED = 2

export interface GuardFs {
  readText(path: string): Promise<string>
  writeText(path: string, text: string): Promise<void>
}

export class StartupGuard {
  private timer: ReturnType<typeof setTimeout> | undefined
  /** True from `begin` finding a crash loop until `reset`: the count is then left alone. */
  private tripped = false

  constructor(
    private fs: GuardFs,
    private path: string,
  ) {}

  private async read() {
    try {
      const count = (JSON.parse(await this.fs.readText(this.path)) as { unfinished?: unknown }).unfinished
      return typeof count === 'number' && count > 0 ? count : 0
    } catch {
      return 0 // not there yet, or unreadable: start counting afresh
    }
  }

  private write(unfinished: number) {
    return this.fs.writeText(this.path, JSON.stringify({ unfinished }) + '\n')
  }

  /**
   * Call before loading any plugin on disk, and wait for it. True if recent starts
   * didn't finish, so this one should be in safe mode.
   */
  async begin() {
    const unfinished = await this.read()
    this.tripped = unfinished >= MAX_UNFINISHED
    if (!this.tripped) await this.write(unfinished + 1)
    return this.tripped
  }

  /** Call once plugins have loaded: if the window is still running later, the start worked. */
  loaded(afterMs = HEALTHY_AFTER_MS) {
    this.timer = setTimeout(() => void this.finished(), afterMs)
  }

  /** The start worked, or the window is closing normally. */
  async finished() {
    clearTimeout(this.timer)
    if (!this.tripped) await this.write(0)
  }

  /** The user left the safe mode this turned on: count from zero again. */
  async reset() {
    this.tripped = false
    await this.finished()
  }
}
