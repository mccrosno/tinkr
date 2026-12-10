// What a card shows instead of its data while a query hasn't been run: the query itself and
// a Run button. Pressing it is the only way a card starts one.

import { onFetched, type NeedsApproval } from '../../data/gated'
import { el } from './dom'

/** `redraw` is called when the query has been run, here or from another card. */
export function runBox(need: NeedsApproval, redraw: () => void, onCleanup: (cleanup: () => void) => void): HTMLElement {
  const run = el('button', { type: 'button', class: 'tk-button primary' }, 'Run')
  const note = el('span', {}, 'Not run yet. Runs only this query.')
  run.addEventListener('click', async () => {
    run.disabled = true
    note.textContent = `Running on ${need.title}…`
    note.classList.remove('failed')
    try {
      await need.run()
    } catch (e) {
      note.textContent = e instanceof Error ? e.message : String(e)
      note.classList.add('failed')
      run.disabled = false
    }
  })
  onCleanup(onFetched(need.key, redraw))
  const box = el('div', { class: 'tkb-run' }, el('pre', {}, el('code', {}, need.text)), el('div', {}, note, run))
  box.dataset.tkPart = 'chat.block.query'
  return box
}
