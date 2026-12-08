// The open Window views, so that the "change window" command (and a plugin's button in a
// view's header) acts on the one last used: several can be open at once.
type Change = () => void

/** Most recently used last. */
let views: Change[] = []

/** Add a view. `use` marks it as the last used one; `remove` forgets it. */
export function addCaptureView(change: Change): { use(): void; remove(): void } {
  views.unshift(change)
  const remove = () => void (views = views.filter((v) => v !== change))
  return {
    use() {
      remove()
      views.push(change)
    },
    remove,
  }
}

/** Ask for another window in the last used view. False when no view is open. */
export function changeCaptureWindow(): boolean {
  const last = views[views.length - 1]
  last?.()
  return !!last
}
