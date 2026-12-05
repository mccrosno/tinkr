// Marks are remembered per picture while Tinkr runs, so closing the viewer loses nothing,
// and a marked-up copy waiting in the message box opens with its marks still movable.

import { defineStore } from 'pinia'
import type { History } from '../markup/model'

export interface Marked {
  /** The picture the marks are drawn on (a data: or blob: address). */
  src: string
  name: string
  history: History
  /** The notes added to the message for this picture, so they're replaced, not repeated. */
  notes: string
}

/** Pictures are kept as long addresses, so only the latest few are remembered. */
const MOST = 12

export const useMarkup = defineStore('markup', () => {
  const kept = new Map<string, Marked>()
  /** A marked-up copy's address -> the original's. */
  const copies = new Map<string, string>()

  /** What is known about the picture at `src`, which may be a copy made from another. */
  const find = (src: string) => kept.get(copies.get(src) ?? src)

  function keep(marked: Marked) {
    kept.delete(marked.src)
    kept.set(marked.src, marked)
    for (const old of [...kept.keys()].slice(0, -MOST)) {
      kept.delete(old)
      for (const [copy, original] of copies) if (original === old) copies.delete(copy)
    }
  }

  function copied(copy: string, original: string) {
    if (copy !== original) copies.set(copy, original)
  }

  return { find, keep, copied }
})
