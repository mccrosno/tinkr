// The `form` block: several questions answered together and sent as one message. The text
// the user will send is shown on the card, and it is exactly what is sent. One item per line:
//
//   > a line or two saying what the answers are for (optional)
//   text id "label" ["hint"]
//   select id "label" First | *Starts here
//   multi id "label" *Ticked | Not ticked
//   slider id "label" min max start [step n]
//   toggle id "label" [on|off]
//
// slider, select and toggle lines are calc's, and are read by calc's parser.

import { parseCalc, startValues, type CalcInput } from './calc'
import { el } from './dom'
import type { BuiltInContext } from './nextCard'

export const FORM_LIMITS = {
  fields: 12,
  /** Characters of one typed answer. */
  answer: 2000,
  intro: 500,
}

export interface TextField {
  kind: 'text'
  id: string
  label: string
  hint: string
}

export interface MultiField {
  kind: 'multi'
  id: string
  label: string
  options: string[]
  /** The options ticked at the start. */
  start: string[]
}

export type FormField = CalcInput | TextField | MultiField

export interface Form {
  intro: string
  fields: FormField[]
}

/** A text's words, a choice's label, a slider's number, a toggle's yes or no, a multi's ticked labels. */
export type FormValue = string | number | boolean | string[]
export type FormValues = Record<string, FormValue>

const TEXT = /^text\s+([A-Za-z_]\w*)\s+"([^"]*)"(?:\s+"([^"]*)")?$/
const MULTI = /^multi\s+([A-Za-z_]\w*)\s+"([^"]*)"\s+(.+)$/

/** One of calc's input lines. Calc wants an out line too, so it is given one. */
function calcLine(line: string): CalcInput {
  return parseCalc(`${line}\nout "-" = 1`).inputs[0]!
}

/** A multi's options are written as a select's, except that several can start with *. */
function multiField(line: string, list: string): MultiField {
  const input = calcLine(line.replace(/^multi/, 'select'))
  if (input.kind !== 'select') throw new Error(`"${line}" isn't a multi line.`)
  const options = input.options.map((o) => o.label)
  const starred = list.split('|').map((cell) => cell.trim().startsWith('*'))
  return { kind: 'multi', id: input.id, label: input.label, options, start: options.filter((_, i) => starred[i]) }
}

export function parseForm(source: string): Form {
  const intro: string[] = []
  const fields: FormField[] = []
  for (const line of source.split('\n').map((l) => l.trim()).filter(Boolean)) {
    if (line.startsWith('>')) {
      intro.push(line.slice(1).trim())
      continue
    }
    const text = TEXT.exec(line)
    const multi = MULTI.exec(line)
    let field: FormField
    if (text) field = { kind: 'text', id: text[1]!, label: text[2]!, hint: text[3] ?? '' }
    else if (multi) field = multiField(line, multi[3]!)
    else if (/^(slider|select|toggle)\s/.test(line)) field = calcLine(line)
    else throw new Error(`"${line}" isn't a text, select, multi, slider or toggle line.`)
    if (!field.label.trim()) throw new Error(`The question "${field.id}" has no label.`)
    if (fields.some((f) => f.id === field.id)) throw new Error(`The name "${field.id}" is used twice.`)
    fields.push(field)
  }
  if (!fields.length) throw new Error('There are no questions.')
  if (fields.length > FORM_LIMITS.fields) throw new Error(`A form takes at most ${FORM_LIMITS.fields} questions.`)
  return { intro: intro.join('\n').slice(0, FORM_LIMITS.intro), fields }
}

/** The saved answer if it still fits the question, else where the question starts. */
export function formValues(form: Form, saved?: unknown): FormValues {
  const kept = (saved ?? {}) as Record<string, unknown>
  const inputs = form.fields.filter((f): f is CalcInput => f.kind !== 'text' && f.kind !== 'multi')
  const values: FormValues = startValues({ inputs, outputs: [], charts: [] }, saved)
  for (const field of form.fields) {
    const was = Object.hasOwn(kept, field.id) ? kept[field.id] : undefined
    if (field.kind === 'text') values[field.id] = typeof was === 'string' ? was.slice(0, FORM_LIMITS.answer) : ''
    else if (field.kind === 'multi') values[field.id] = Array.isArray(was) ? field.options.filter((o) => was.includes(o)) : field.start
  }
  return values
}

/** A slider's number as written, without the tail that adding steps can leave. */
const plain = (n: number) => String(Number(n.toPrecision(12)))

/** One question's answer in words. Empty means there is nothing to say. */
function answer(field: FormField, value: FormValue) {
  if (field.kind === 'text') return String(value).trim()
  if (field.kind === 'multi') return (value as string[]).join(', ') || 'none'
  if (field.kind === 'toggle') return value ? 'yes' : 'no'
  return field.kind === 'slider' ? plain(value as number) : String(value)
}

/** The message the form sends: a line for each answered question. */
export function formMessage(form: Form, values: FormValues): string {
  return form.fields
    .flatMap((field) => {
      const said = answer(field, values[field.id]!)
      if (!said) return []
      const label = field.label.trim().replace(/\s*:$/, '')
      const head = label.endsWith('?') ? label : `${label}:`
      // An answer of several lines goes under its question, indented.
      return said.includes('\n') ? [`${head}\n  ${said.replace(/\r?\n/g, '\n  ')}`] : [`${head} ${said}`]
    })
    .join('\n')
}

let forms = 0

/** One question's row. `changed` is told what the user answered. */
function draw(field: FormField, id: string, value: FormValue, changed: (value: FormValue) => void) {
  const controls: (HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[] = []
  let node: HTMLElement
  if (field.kind === 'multi') {
    const ticked = value as string[]
    const boxes = field.options.map((option) => {
      const box = el('input', { type: 'checkbox' })
      box.checked = ticked.includes(option)
      box.addEventListener('change', () => changed(field.options.filter((_, i) => (controls[i] as HTMLInputElement).checked)))
      controls.push(box)
      return el('label', { class: 'tkb-form-option' }, box, el('span', {}, option))
    })
    // A group of boxes is named by a legend, which a label can't do.
    node = el('fieldset', { class: 'tkb-form-field' }, el('legend', { class: 'tkb-form-label' }, field.label), el('div', { class: 'tkb-form-control tkb-form-options' }, ...boxes))
  } else {
    const control = el('div', { class: 'tkb-form-control' })
    if (field.kind === 'text') {
      const area = el('textarea', { id, class: 'tk-input tkb-form-text', rows: 2, maxlength: FORM_LIMITS.answer, placeholder: field.hint || undefined })
      area.value = value as string
      area.addEventListener('input', () => changed(area.value))
      controls.push(area)
      control.append(area)
    } else if (field.kind === 'select') {
      const list = el('select', { id, class: 'tk-input tkb-form-select' }, ...field.options.map((o) => el('option', { value: o.label }, o.label)))
      list.value = value as string
      list.addEventListener('change', () => changed(list.value))
      controls.push(list)
      control.append(list)
    } else if (field.kind === 'slider') {
      const range = el('input', { id, type: 'range', class: 'tkb-form-range', min: field.min, max: field.max, step: field.step })
      range.value = String(value)
      const shown = el('b', { class: 'tkb-form-number' }, plain(Number(range.value)))
      range.addEventListener('input', () => {
        shown.textContent = plain(Number(range.value))
        changed(Number(range.value))
      })
      // The browser moves a start that is between steps onto one, and that is what gets sent.
      if (Number(range.value) !== value) changed(Number(range.value))
      controls.push(range)
      control.append(range, shown)
    } else {
      const box = el('input', { id, type: 'checkbox', class: 'tk-switch', role: 'switch' })
      box.checked = value as boolean
      box.addEventListener('change', () => changed(box.checked))
      controls.push(box)
      control.append(box)
    }
    node = el('div', { class: 'tkb-form-field' }, el('label', { class: 'tkb-form-label', for: id }, field.label), control)
  }
  node.dataset.tkPart = 'chat.block.input'
  node.dataset.tkKind = field.kind
  return { node, controls }
}

export function drawForm(host: HTMLElement, block: BuiltInContext) {
  const form = parseForm(block.source)
  const prefix = `tkb-form-${++forms}`
  // Kept: the answers so far, and the message once it was sent.
  const kept = (block.state.get() ?? {}) as { values?: unknown; sent?: unknown }
  let sent = typeof kept.sent === 'string' ? kept.sent : null
  let sending = false
  let can = false
  const values = formValues(form, kept.values)
  const save = () => block.state.set(sent === null ? { values } : { values, sent })

  const heading = el('div', { class: 'tkb-form-heading' })
  const message = el('div', { class: 'tkb-form-message' })
  const preview = el('div', { class: 'tkb-form-preview', role: 'group', 'aria-label': 'The message this form sends' }, heading, message)
  preview.dataset.tkPart = 'chat.block.output'
  const send = el('button', { type: 'button', class: 'tk-button primary tkb-form-send' }, 'Send', el('kbd', {}, 'Ctrl ⏎'))
  const note = el('small', { class: 'tkb-form-note' })

  const rows = form.fields.map((field, i) =>
    draw(field, `${prefix}-${i}`, values[field.id]!, (value) => {
      values[field.id] = value
      save()
      update()
    }),
  )

  const ready = () => can && !sending && sent === null && formMessage(form, values) !== ''
  function update() {
    const done = sent !== null
    for (const row of rows) for (const control of row.controls) control.disabled = done || sending
    const text = sent ?? formMessage(form, values)
    heading.textContent = done ? 'Sent' : 'Will send'
    message.textContent = text || 'Nothing yet: answer a question.'
    message.classList.toggle('tkb-form-empty', !text)
    send.hidden = done
    send.disabled = !ready()
    note.hidden = done || can || sending
  }

  const submit = async () => {
    if (!ready()) return
    const text = formMessage(form, values)
    sending = true
    update()
    const went = await block.reply(text)
    sending = false
    if (went) {
      sent = text
      save()
    }
    update()
  }
  send.addEventListener('click', () => void submit())
  note.textContent = 'Send works while this is the latest reply and nothing is attached to your message.'

  const card = el('div', { class: 'tkb-form' })
  if (form.intro) card.append(el('p', { class: 'tkb-form-intro' }, form.intro))
  card.append(...rows.map((r) => r.node), preview, el('div', { class: 'tkb-form-actions' }, send, note))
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
