// tk-code-block: code in the editor's colours, from the parsers and token colours replies
// use (chat/highlight.ts). The colouring comes as pieces of text and classes, drawn with
// textContent, one element per line; line numbers are a CSS counter, so they cost no
// elements and are never copied with the text.
//
// It never holds the page up: past HIGHLIGHT_MAX characters the code stays plain, a
// parser that is still loading draws it plain first and coloured once it's there, and
// very long code is cut (with a note) before anything is drawn.

import type { ComponentDefinition } from '../../../plugins/api'
import { highlightPieces, highlighterReady, highlighterState } from '../../../chat/highlight'
import { capText, MARKDOWN_MAX_CHARS } from './markdown'

/** Past this, code is drawn plain (replies use the same limit). */
export const HIGHLIGHT_MAX = 20_000
/** Lines drawn at most, whatever `maxChars` allows. */
export const CODE_MAX_LINES = 10_000
const COPIED_MS = 1500

let ids = 0

/** Code → one array of [text, classes] pieces per line. Plain lines are one piece with no classes. */
export function codeLines(code: string, language: string): { lines: [string, string][][]; colored: boolean } {
  const lines: [string, string][][] = [[]]
  const colored = !!language && code.length <= HIGHLIGHT_MAX && highlightPieces(code, language, (text, classes) => void lines[lines.length - 1]!.push([text, classes]), () => void lines.push([]))
  if (colored) return { lines, colored }
  return { lines: code.split('\n').map((line) => [[line, '']]), colored: false }
}

const part = (piece: string) => `component.tk-code-block.${piece}`

export const codeBlock: ComponentDefinition = {
  name: 'code-block',
  version: '1.0.0',
  display: 'block',
  docs: 'Code in the editor\'s colours, with optional line numbers, wrapping, a copy button and a "Show all" fold for long code.',
  props: {
    code: { type: 'string', default: '', description: 'The code (text, never markup).' },
    language: { type: 'string', default: '', description: 'ts, js, json, py, rs, css, html, sql, sh, yaml, diff and others replies colour; anything else is plain.' },
    lineNumbers: { type: 'boolean', default: false },
    wrap: { type: 'boolean', default: false, description: 'Wrap long lines instead of scrolling sideways.' },
    copy: { type: 'boolean', default: true, description: 'A Copy button.' },
    maxLines: { type: 'number', default: 0, min: 0, description: 'Fold code longer than this, with "Show all"; 0 never.' },
    maxChars: { type: 'number', default: 20_000, min: 1, max: MARKDOWN_MAX_CHARS, description: 'Longer code is cut here, with a note.' },
    label: { type: 'string', description: 'What the code is, read by screen readers (the language otherwise).' },
  },
  parts: { root: 'The block', bar: 'Language and Copy', code: 'The code', line: 'One line', foot: 'The fold toggle and notes' },
  tokens: {
    '--tk-code-block-bg': 'Background (the code background)',
    '--tk-code-block-gutter': 'Colour of the line numbers',
    '--tk-code-block-max-height': 'Height past which it scrolls (none by default)',
  },
  example: {
    code: 'export function total(rows: { price: number; qty: number }[]) {\n  // Sum of each line\n  return rows.reduce((sum, r) => sum + r.price * r.qty, 0)\n}\n\nconsole.log(total([{ price: 3.5, qty: 2 }]))',
    language: 'ts',
    lineNumbers: true,
  },
  css: `
.tk-code { --tkc-digits: 2; display: flex; flex-direction: column; min-width: 0; overflow: hidden; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: var(--tk-code-block-bg, var(--tk-code-bg, var(--tk-surface-2))); color: var(--tk-text); font-size: calc(14px * var(--tk-text-scale)); }
.tk-code [hidden] { display: none; }
.tk-code-bar { display: flex; align-items: center; gap: 8px; min-height: 26px; padding: 2px 4px 2px 10px; border-bottom: 1px solid var(--tk-border); font-size: calc(11.5px * var(--tk-text-scale)); }
.tk-code-lang { flex: 1 1 auto; min-width: 0; overflow: hidden; color: var(--tk-text-muted); text-overflow: ellipsis; white-space: nowrap; }
.tk-code-copy, .tk-code-more { flex: none; min-height: 22px; padding: 0 8px; border: 1px solid transparent; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); font: inherit; cursor: pointer; }
.tk-code-copy:hover, .tk-code-more:hover { border-color: var(--tk-border); color: var(--tk-text); }
.tk-code-copy[data-copied] { color: var(--tk-ok); }
.tk-code-copy:focus-visible, .tk-code-more:focus-visible, .tk-code-pre:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: -2px; }
/* Font size comes from .tk-code: Tinkr's base style makes pre and code each 0.92em of what
   holds them (as in replies), and that rule wins over this layer. Heights are in the code's em. */
.tk-code-pre { margin: 0; padding: 8px 0; max-height: var(--tk-code-block-max-height, none); overflow: auto; line-height: 1.5; tab-size: 4; counter-reset: tkc-line; }
.tk-code-code { display: block; min-width: max-content; }
.tk-code-line { display: block; min-height: 1.5em; padding: 0 12px; white-space: pre; }
.tk-code[data-wrap] .tk-code-code { min-width: 0; }
.tk-code[data-wrap] .tk-code-line { white-space: pre-wrap; overflow-wrap: anywhere; }
.tk-code[data-numbers] .tk-code-line { position: relative; padding-left: calc(var(--tkc-digits) * 1ch + 24px); }
.tk-code[data-numbers] .tk-code-line::before { counter-increment: tkc-line; content: counter(tkc-line); position: absolute; left: 0; width: calc(var(--tkc-digits) * 1ch + 10px); color: var(--tk-code-block-gutter, var(--tk-text-muted)); text-align: right; user-select: none; }
.tk-code[data-folded] .tk-code-code { max-height: calc(var(--tkc-fold) * 1.5em); overflow: hidden; }
.tk-code-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px; padding: 2px 4px 2px 10px; border-top: 1px solid var(--tk-border); color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); }
.tk-code-note { min-width: 0; font-style: italic; }
.tk-code-live { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`,
  create(props, ctx) {
    const h = ctx.h
    const id = `tk-code-${++ids}`
    const lang = h('span.tk-code-lang')
    const live = h('span.tk-code-live', { 'aria-live': 'polite' })
    const copyButton = h('button.tk-code-copy', { type: 'button', text: 'Copy', 'aria-label': 'Copy code' }) as HTMLButtonElement
    const bar = h('div.tk-code-bar', { 'data-tk-part': part('bar') }, lang, copyButton, live)
    const code = h('code.tk-code-code')
    // Focusable so a code block that scrolls sideways can be scrolled with the keyboard.
    const pre = h('pre.tk-code-pre', { id, role: 'region', tabindex: '0', 'data-tk-part': part('code') }, code)
    const note = h('span.tk-code-note', { hidden: true })
    const more = h('button.tk-code-more', { type: 'button', 'aria-controls': id, hidden: true }) as HTMLButtonElement
    const foot = h('div.tk-code-foot', { 'data-tk-part': part('foot'), hidden: true }, note, more)
    const root = h('div.tk-code', { 'data-tk-part': part('root') }, bar, pre, foot)

    let drawn = ''
    let lineCount = 0
    let open = false
    let copiedTimer: ReturnType<typeof setTimeout> | undefined
    ctx.onDispose(() => clearTimeout(copiedTimer))

    function draw(force = false) {
      const text = String(props.code ?? '')
      const language = String(props.language ?? '').trim()
      const key = `${language}\u0000${Number(props.maxChars) || 0}\u0000${text}`
      if (key === drawn && !force) return
      drawn = key
      const capped = capText(text, Number(props.maxChars) || 0)
      const made = codeLines(capped.shown, language)
      const colored = made.colored
      let lines = made.lines
      const tooMany = lines.length > CODE_MAX_LINES
      if (tooMany) lines = lines.slice(0, CODE_MAX_LINES)
      // One pass into a fragment: one element per line, a span per coloured piece.
      const fragment = document.createDocumentFragment()
      for (const pieces of lines) {
        const line = document.createElement('span')
        line.className = 'tk-code-line'
        for (const [piece, classes] of pieces) {
          if (!classes) line.append(piece)
          else {
            const span = document.createElement('span')
            span.className = classes
            span.textContent = piece
            line.append(span)
          }
        }
        fragment.append(line)
      }
      code.replaceChildren(fragment)
      lineCount = lines.length
      root.style.setProperty('--tkc-digits', String(String(lineCount).length))
      let cutText = ''
      if (capped.cut || tooMany) cutText = `Showing the first ${tooMany ? `${CODE_MAX_LINES.toLocaleString('en-US')} lines` : `${capped.shown.length.toLocaleString('en-US')} characters`} of ${text.length.toLocaleString('en-US')} characters.`
      else if (language && !colored && text.length > HIGHLIGHT_MAX) cutText = 'Too long to colour.'
      note.textContent = cutText
      note.hidden = !cutText
      fold()
      if (language && !colored && text.length <= HIGHLIGHT_MAX && highlighterState(language) === 'loading') {
        void highlighterReady(language).then((ready) => {
          if (ready && drawn === key && !ctx.signal.aborted) ctx.frame(() => drawn === key && draw(true))
        })
      }
    }

    /** Fold or unfold, and show the foot only when it has something in it. */
    function fold() {
      const max = Number(props.maxLines) || 0
      const foldable = max > 0 && lineCount > max
      const folded = foldable && !open
      root.toggleAttribute('data-folded', folded)
      if (folded) root.style.setProperty('--tkc-fold', String(max))
      more.hidden = !foldable
      if (foldable) {
        more.textContent = open ? 'Show less' : `Show all ${lineCount.toLocaleString('en-US')} lines`
        more.setAttribute('aria-expanded', String(open))
      }
      foot.hidden = more.hidden && note.hidden
    }

    function head() {
      const language = String(props.language ?? '').trim()
      lang.textContent = language
      const copy = props.copy !== false
      copyButton.hidden = !copy
      bar.hidden = !copy && !language
      root.toggleAttribute('data-wrap', props.wrap === true)
      root.toggleAttribute('data-numbers', props.lineNumbers === true)
      const label = props.label ? String(props.label) : language ? `${language} code` : 'Code'
      pre.setAttribute('aria-label', label)
    }

    async function copy() {
      let ok = true
      try {
        await navigator.clipboard.writeText(String(props.code ?? ''))
      } catch {
        ok = false
      }
      if (ctx.signal.aborted) return
      copyButton.textContent = ok ? 'Copied' : 'Couldn’t copy'
      copyButton.toggleAttribute('data-copied', ok)
      live.textContent = ok ? 'Copied' : 'Couldn’t copy'
      clearTimeout(copiedTimer)
      copiedTimer = setTimeout(() => {
        copyButton.textContent = 'Copy'
        copyButton.removeAttribute('data-copied')
        live.textContent = ''
      }, COPIED_MS)
    }

    root.addEventListener('click', (e) => {
      const target = e.target as Element
      if (copyButton.contains(target)) return void copy()
      if (more.contains(target)) {
        open = !open
        fold()
      }
    }, { signal: ctx.signal })

    head()
    draw()
    return {
      el: root,
      update(next, prev) {
        props = next
        head()
        draw()
        if (next.maxLines !== prev.maxLines) fold()
      },
    }
  },
}
