// Small marks beside the scrollbar showing where the changes are in a long file: green for
// added or changed lines, red where lines were only removed. Clicking one goes to that change.
// Only drawn when the document is being compared with another (a review or a Changes diff).

import { getChunks } from '@codemirror/merge'
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'

/** A tick is at least this tall, so a one-line change in a long file can still be seen. */
const MIN_TICK = 3

interface Tick {
  /** Where, as a fraction of the document's height. */
  at: number
  /** How tall, as a fraction. */
  size: number
  /** Where a click goes. */
  pos: number
  removedOnly: boolean
}

export const changeTicks = ViewPlugin.fromClass(
  class {
    dom = document.createElement('div')
    constructor(readonly view: EditorView) {
      this.dom.className = 'tk-change-ticks'
      this.dom.setAttribute('aria-hidden', 'true')
      view.dom.appendChild(this.dom)
      this.dom.addEventListener('mousedown', (e) => {
        const tick = (e.target as HTMLElement).closest<HTMLElement>('[data-pos]')
        if (!tick) return
        e.preventDefault()
        const pos = Math.min(Number(tick.dataset.pos), this.view.state.doc.length)
        this.view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) })
        this.view.focus()
      })
      this.measure()
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.geometryChanged || u.viewportChanged || u.transactions.some((tr) => tr.reconfigured)) this.measure()
    }
    measure() {
      this.view.requestMeasure({
        key: 'tk-change-ticks',
        read: (view): { ticks: Tick[]; right: number; height: number } => {
          const chunks = getChunks(view.state)?.chunks ?? []
          const total = Math.max(1, view.contentHeight)
          const ticks = chunks.map((c): Tick => {
            const top = view.lineBlockAt(c.fromB)
            const bottom = c.toB > c.fromB ? view.lineBlockAt(Math.max(c.fromB, c.endB)) : top
            return { at: top.top / total, size: (bottom.bottom - top.top) / total, pos: c.fromB, removedOnly: c.toB === c.fromB }
          })
          // Beside the scrollbar, not over it, so the bar can still be grabbed.
          const bar = view.scrollDOM.offsetWidth - view.scrollDOM.clientWidth
          return { ticks, right: bar, height: view.scrollDOM.clientHeight }
        },
        write: ({ ticks, right, height }) => {
          this.dom.style.right = `${right}px`
          this.dom.style.height = `${height}px`
          this.dom.style.display = ticks.length ? '' : 'none'
          const wanted = ticks.map((t) => `${t.at}|${t.size}|${t.pos}|${t.removedOnly}`).join(';')
          if (this.dom.dataset.drawn === wanted) return
          this.dom.dataset.drawn = wanted
          this.dom.replaceChildren(
            ...ticks.map((t) => {
              const el = document.createElement('i')
              el.dataset.pos = String(t.pos)
              if (t.removedOnly) el.className = 'removed'
              el.style.top = `${t.at * 100}%`
              el.style.minHeight = `${MIN_TICK}px`
              el.style.height = `${t.size * 100}%`
              return el
            }),
          )
        },
      })
    }
    destroy() {
      this.dom.remove()
    }
  },
)
