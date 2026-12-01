// Noticing that something on screen may have moved: changes to the page, scrolling,
// resizing, typing, transitions ending. Overlays measure again then.
//
// What plugins put on screen through `api.ui` is ignored, or a plugin moving its own
// element in answer to a change would count as the next change, for ever.

/** Marks Tinkr's holders of plugins' own content: overlays and slots. */
export const OURS = '[data-tk-overlay], [data-tk-slot]'

/** The parts of a MutationRecord and its nodes this uses (tests pass plain objects). */
export interface ChangedNode {
  nodeType: number
  parentElement?: ChangedNode | null
  closest?(selector: string): unknown
  matches?(selector: string): boolean
}
export interface Change {
  type: string
  target: ChangedNode
  addedNodes?: Iterable<ChangedNode>
  removedNodes?: Iterable<ChangedNode>
}

const ELEMENT = 1
const IGNORED = `${OURS}, head`

/** Is this change inside a plugin's overlay or slot (or a stylesheet), or the adding or removing of one? */
export function isOurs(change: Change) {
  const node = change.target.nodeType === ELEMENT ? change.target : change.target.parentElement
  if (node?.closest?.(IGNORED)) return true
  if (change.type !== 'childList') return false
  const moved = [...(change.addedNodes ?? []), ...(change.removedNodes ?? [])]
  return moved.length > 0 && moved.every((n) => n.nodeType === ELEMENT && n.matches?.(`${OURS}, style`))
}

/** Events that can move things without changing the page. */
const EVENTS = ['scroll', 'input', 'transitionend', 'animationend', 'load'] as const

/** Call `dirty` (possibly very often) whenever something may have moved. Returns the way to stop. */
export function watchPage(dirty: () => void) {
  const mutations = new MutationObserver((records) => {
    if (records.some((r) => !isOurs(r as unknown as Change))) dirty()
  })
  mutations.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true })
  const onEvent = (e: Event) => {
    if (!(e.target instanceof Element && e.target.closest(OURS))) dirty()
  }
  // Capture: scrolling and loading don't bubble.
  for (const type of EVENTS) document.addEventListener(type, onEvent, true)
  window.addEventListener('resize', dirty)
  document.fonts?.addEventListener('loadingdone', dirty)
  return () => {
    mutations.disconnect()
    for (const type of EVENTS) document.removeEventListener(type, onEvent, true)
    window.removeEventListener('resize', dirty)
    document.fonts?.removeEventListener('loadingdone', dirty)
  }
}
