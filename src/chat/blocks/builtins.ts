// Tinkr's own reply blocks. They register through `api.chat.registerBlock` like a plugin's,
// so a plugin can replace any of them. What Claude is told about them is in the sidecar's
// prompt (sidecar/src/replyBlocks.ts): keep the two in step.

import type { ReplyBlockDefinition } from '../../plugins/api'
import { drawChart } from './chart'
import { parseDiff, type DiffContext } from './diff'
import { el } from './dom'
import { drawFlow } from './flow'
import { renderMath } from '../math'
import { compileFormula, formatNumber, withUnit } from './formula'
import { parseCalc, parseChart, parseChecklist, parseFlow, parseMedia, parseNextBlock, parseStats, parseSteps } from './parse'

export const BUILT_IN_BLOCKS: ReplyBlockDefinition[] = [
  {
    name: 'next',
    frame: 'none',
    render(host, block) {
      const { summary, options } = parseNextBlock(block.source)
      // What was pressed is kept, so the choice is still marked when the chat is reopened.
      const kept = block.state.get()
      let picked = typeof kept === 'number' && kept >= 0 && kept < options.length ? kept : -1
      let can = false
      const buttons = options.map((option, i) => {
        // The first choice is the one Claude recommends: it gets the accent color.
        const button = el('button', { type: 'button', class: `tk-button tkb-next-option${i === 0 ? ' primary' : ''}`, title: option.message === option.label ? undefined : option.message }, option.label)
        if (i === 0) button.dataset.recommended = 'true'
        button.addEventListener('click', async () => {
          if (picked >= 0 || !can) return
          picked = i
          update()
          if (await block.reply(option.message)) block.state.set(i)
          else {
            picked = -1
            update()
          }
        })
        return button
      })
      const update = () => {
        buttons.forEach((button, i) => {
          button.disabled = picked >= 0 || !can
          button.setAttribute('aria-pressed', String(i === picked))
          // The recommended choice is only picked out until something is chosen; after that the one chosen is.
          button.classList.toggle('primary', i === 0 && picked < 0)
        })
      }
      block.canReply((now) => {
        can = now
        update()
      })
      const card = el('div', { class: 'tkb-next' })
      if (summary) card.append(el('p', { class: 'tkb-next-summary' }, summary))
      card.append(el('div', { class: 'tkb-next-options' }, ...buttons))
      host.append(card)
    },
  },
  {
    name: 'stats',
    render(host, block) {
      const tiles = parseStats(block.source).map((stat) => {
        const tile = el('div', { class: 'tkb-stat' }, el('small', {}, stat.label), el('strong', {}, stat.value))
        if (stat.note) tile.append(el('em', {}, stat.note))
        if (stat.meter !== undefined) tile.append(el('div', { class: 'tkb-meter' }, el('i', { style: `width:${stat.meter}%` })))
        return tile
      })
      host.append(el('div', { class: 'tkb-stats' }, ...tiles))
    },
  },
  {
    name: 'chart',
    render: (host, block) => drawChart(host, parseChart(block.source)),
  },
  {
    name: 'flow',
    render: (host, block) => drawFlow(host, parseFlow(block.source)),
  },
  {
    name: 'checklist',
    render(host, block) {
      const items = parseChecklist(block.source)
      const kept = block.state.get()
      const done = items.map((item, i) => (Array.isArray(kept) && typeof kept[i] === 'boolean' ? (kept[i] as boolean) : item.done))
      const count = el('div', { class: 'tkb-count' })
      const bar = el('i')
      const update = () => {
        const n = done.filter(Boolean).length
        count.textContent = `${n} of ${done.length} done`
        bar.style.width = `${(n / done.length) * 100}%`
      }
      const rows = items.map((item, i) => {
        const input = el('input', { type: 'checkbox' })
        input.checked = done[i]!
        input.addEventListener('change', () => {
          done[i] = input.checked
          block.state.set(done)
          update()
        })
        return el('label', { class: 'tkb-check' }, input, el('span', {}, item.text))
      })
      update()
      host.append(el('div', { class: 'tkb-meter' }, bar), count, ...rows)
    },
  },
  {
    name: 'steps',
    render(host, block) {
      const rows = parseSteps(block.source).map((step, i) => {
        const head = el('div', {}, el('b', {}, step.name))
        if (step.when) head.append(el('small', {}, step.when))
        return el('li', {}, el('span', { class: 'tkb-number' }, String(i + 1)), el('div', {}, head, el('p', {}, step.text)))
      })
      host.append(el('ol', { class: 'tkb-steps' }, ...rows))
    },
  },
  {
    name: 'calc',
    render(host, block) {
      const { sliders, outputs } = parseCalc(block.source)
      const names = sliders.map((s) => s.id)
      const kept = block.state.get() as Record<string, unknown> | null
      const values: Record<string, number> = {}
      const results = outputs.map((o) => ({ ...o, work: compileFormula(o.formula, names), shown: el('strong') }))
      const update = () => {
        for (const r of results) r.shown.textContent = withUnit(r.work(values), r.unit)
      }
      for (const s of sliders) {
        const saved = kept?.[s.id]
        values[s.id] = typeof saved === 'number' && saved >= s.min && saved <= s.max ? saved : s.start
        const input = el('input', { type: 'range', min: s.min, max: s.max, step: s.step, 'aria-label': s.label })
        input.value = String(values[s.id])
        const shown = el('b', {}, formatNumber(values[s.id]!))
        input.addEventListener('input', () => {
          values[s.id] = Number(input.value)
          shown.textContent = formatNumber(values[s.id]!)
          block.state.set(values)
          update()
        })
        host.append(el('div', { class: 'tkb-field' }, el('span', {}, s.label), input, shown))
      }
      update()
      host.append(el('div', { class: 'tkb-stats tkb-results' }, ...results.map((r) => el('div', { class: 'tkb-stat' }, el('small', {}, r.label), r.shown))))
    },
  },
  {
    name: 'diff',
    title: 'Changes',
    render(host, block: DiffContext) {
      const opener = (name: string, line: number | null, attrs: Record<string, string | number>, ...kids: (Node | string)[]) => {
        const button = el('button', { type: 'button', ...attrs }, ...kids)
        button.addEventListener('click', () => block.openFile?.(name, line))
        return button
      }
      const files = parseDiff(block.source).map((file) => {
        const section = el('div')
        if (file.name) {
          section.append(el('div', { class: 'tkb-diff-file' }, opener(file.name, file.rows.find((r) => r.line)?.line ?? null, { class: 'tkb-diff-name', title: 'Open in the editor' }, file.name), el('b', { class: 'tkb-diff-plus' }, `+${file.added}`), el('b', { class: 'tkb-diff-minus' }, `−${file.removed}`)))
        }
        for (const row of file.rows) {
          if (row.type === 'hunk') {
            section.append(el('div', { class: 'tkb-diff-hunk' }, row.text))
            continue
          }
          const text = row.parts ? row.parts.map((p) => (p.changed ? el('mark', {}, p.text) : p.text)) : [row.text]
          // Out of the Tab order: a long diff would have hundreds of stops. The file name is in it.
          const open = file.name && row.line ? [opener(file.name, row.line, { class: 'tkb-diff-open', title: `Open line ${row.line} in the editor`, 'aria-label': `Open line ${row.line} in the editor`, tabindex: -1 }, 'Open ↗')] : []
          section.append(
            el(
              'div',
              { class: `tkb-diff-line tkb-diff-${row.type}` },
              el('span', {}, String(row.oldNo ?? '')),
              el('span', {}, String(row.newNo ?? '')),
              el('span', {}, row.type === 'add' ? '+' : row.type === 'del' ? '−' : ''),
              el('span', { class: 'tkb-diff-text' }, ...text),
              ...open,
            ),
          )
        }
        return section
      })
      host.append(el('div', { class: 'tkb-diff' }, ...files))
    },
  },
  {
    name: 'math',
    frame: 'none',
    render(host, block) {
      const area = el('div', { class: 'math-block' })
      // KaTeX's own markup, made from the text with `trust: false` (see ../math.ts).
      area.innerHTML = renderMath(block.source, true)
      host.append(area)
    },
  },
  {
    name: 'media',
    // Pictures beside text, as part of the reply: no card around it.
    frame: 'none',
    render(host, block) {
      const rows = parseMedia(block.source).map((row) => {
        const text = el('div', { class: 'tkb-media-text' })
        block.markdown(text, row.text)
        if (!row.picture) return el('div', { class: 'tkb-media-row' }, text)
        const picture = el('div', { class: 'tkb-media-picture' })
        block.picture(picture, row.picture, row.alt)
        return el('div', { class: 'tkb-media-row' }, picture, text)
      })
      host.append(el('div', { class: 'tkb-media' }, ...rows))
    },
  },
]
