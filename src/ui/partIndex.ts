// What `querySelectorAll` answered for a part selector, remembered until the answer could
// differ. Overlays and watchers look parts up in every frame in which anything changed, and
// scanning a long conversation each time kept a CPU core busy (see the tests for the rules).
//
// Every selector asked here must be made of `data-tk-*` attributes and start from a part:
// a result can then only change when such an attribute does, or when an element holding a
// part comes or goes. Styles, classes and text are free to change.

import type { QueryRoot } from './targets'

const ATTRIBUTES = ['data-tk-part', 'data-tk-role', 'data-tk-panel', 'data-tk-state']
const PART = '[data-tk-part]'
const ELEMENT = 1

const holdsPart = (node: Node) => node.nodeType === ELEMENT && ((node as Element).matches(PART) || !!(node as Element).querySelector(PART))

export class PartIndex implements QueryRoot {
  private results = new Map<string, Element[]>()
  private observer: MutationObserver | null = null

  constructor(private doc: () => Document = () => document) {}

  querySelectorAll(selector: string): Element[] {
    // Changes made just now haven't been delivered to the observer yet.
    if (this.observer) this.read(this.observer.takeRecords())
    else this.watch()
    let found = this.results.get(selector)
    if (!found) this.results.set(selector, (found = [...this.doc().querySelectorAll(selector)]))
    return found.slice()
  }

  /** Stop observing and forget everything. */
  stop() {
    this.observer?.disconnect()
    this.observer = null
    this.results.clear()
  }

  private watch() {
    const root = this.doc().documentElement
    const view = this.doc().defaultView ?? window
    this.observer = new view.MutationObserver((records) => this.read(records))
    this.observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ATTRIBUTES })
  }

  private read(records: MutationRecord[]) {
    if (!this.results.size) return
    for (const r of records) {
      if (r.type === 'attributes' || [...r.addedNodes].some(holdsPart) || [...r.removedNodes].some(holdsPart)) {
        this.results.clear()
        return
      }
    }
  }
}
