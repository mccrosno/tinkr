// Drawing a "next" block: the choices as radio buttons or checkboxes, any optional extras,
// and Send. Styled like the question card, and only what is ticked is sent.

import type { ReplyBlockContext } from '../../plugins/api'
import type { StyleRule } from './styling'
import { el } from './dom'
import { parseNextBlock, type NextOption } from './parse'

/** What Tinkr's own blocks get besides the plugin API. */
export interface BuiltInContext extends ReplyBlockContext {
  /** Hear Ctrl+Enter while the message box is empty. Return true if it was used. */
  onSendKey?(press: () => boolean): void
  /** The card's style lines, for what it draws itself rather than by CSS. */
  looks?: StyleRule[]
  /** Drawn as a section of another card. */
  inside?: boolean
  /** For a card template, which draws in a frame: what the card's header and menu chose. */
  frame?: FrameHost
}

/** What a template's frame is told by the card around it. */
export interface FrameHost {
  get(): { skin: string; css: string; params: Record<string, unknown>; muted: boolean }
  /** Hear when the looks menu changes any of that. Returns how to stop. */
  onChange(listener: () => void): () => void
}

let cards = 0

export function drawNext(host: HTMLElement, block: BuiltInContext) {
  const { summary, several, options, extras } = parseNextBlock(block.source)
  const name = `tkb-next-${++cards}`
  // What was sent is kept (as indexes, extras after the choices), so a reopened chat shows it.
  const kept = block.state.get()
  let sent = Array.isArray(kept)
  let can = false

  const row = (option: NextOption, type: 'radio' | 'checkbox') => {
    const input = el('input', { type, name: type === 'radio' ? name : undefined })
    input.addEventListener('change', () => update())
    const text = el('span', {}, option.text)
    if (option.note) text.append(el('small', {}, option.note))
    return { input, option, node: el('label', { class: 'tkb-next-option' }, input, text) }
  }
  const main = options.map((o) => row(o, several ? 'checkbox' : 'radio'))
  const optional = extras.map((o) => row(o, 'checkbox'))
  const rows = [...main, ...optional]
  if (Array.isArray(kept)) rows.forEach((r, i) => (r.input.checked = kept.includes(i)))
  // The first choice is the one recommended: it starts picked, so Ctrl+Enter sends it.
  else if (!several) main[0]!.input.checked = true

  const ready = () => can && !sent && main.some((r) => r.input.checked)
  const send = el('button', { type: 'button', class: 'tk-button primary' }, 'Send', el('kbd', {}, 'Ctrl ⏎'))
  const submit = async () => {
    if (!ready()) return
    const picked = rows.flatMap((r, i) => (r.input.checked ? [i] : []))
    sent = true
    update()
    if (await block.reply(picked.map((i) => rows[i]!.option.text).join('\n'))) block.state.set(picked)
    else {
      sent = false
      update()
    }
  }
  send.addEventListener('click', () => void submit())

  const card = el('div', { class: 'tkb-next', role: 'group' })
  function update() {
    for (const r of rows) r.input.disabled = sent || !can
    send.disabled = !ready()
    card.classList.toggle('tkb-next-live', can && !sent)
  }

  if (summary) card.append(el('p', { class: 'tkb-next-summary' }, summary))
  if (several) card.append(el('small', {}, 'Pick as many as apply.'))
  card.append(...main.map((r) => r.node))
  if (optional.length) card.append(el('div', { class: 'tkb-next-extras' }, el('small', {}, 'Optional'), ...optional.map((r) => r.node)))
  card.append(el('div', {}, send))
  host.append(card)

  update()
  block.canReply((now) => {
    can = now
    update()
  })
  block.onSendKey?.(() => {
    // Not when the card is out of sight (another panel is in front of the chat).
    if (!ready() || !card.getClientRects().length) return false
    void submit()
    return true
  })
}
