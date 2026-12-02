// The prompt stream of a turn: the first message, then any the user sends while it runs.

/** A queue that can be read as an async stream. Reading waits when it's empty, until `end`. */
export class InputStream<T> {
  private items: T[] = []
  private ended = false
  /** Wakes `read` when something changes. */
  private wake = () => {}

  push(item: T) {
    if (this.ended) return
    this.items.push(item)
    this.wake()
  }

  end() {
    this.ended = true
    this.wake()
  }

  async *read(): AsyncGenerator<T> {
    for (;;) {
      const item = this.items.shift()
      if (item !== undefined) yield item
      else if (this.ended) return
      else await new Promise<void>((r) => (this.wake = r))
    }
  }
}
