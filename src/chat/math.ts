// Equations in replies, set by KaTeX: `$$ … $$` or `\[ … \]` on their own lines, and
// `\( … \)` or `$$ … $$` within a line. A single dollar sign is left alone: replies talk
// about prices and shell variables far more often than they mean math.

import type MarkdownIt from 'markdown-it'
import katex from 'katex'

export function renderMath(tex: string, display: boolean) {
  // `trust: false`: no links, classes or pictures from the formula. A mistake shows in place.
  return katex.renderToString(tex, { displayMode: display, throwOnError: false, trust: false, strict: 'ignore', maxExpand: 500, maxSize: 40 })
}

const PAIRS = [
  { open: '$$', close: '$$' },
  { open: '\\[', close: '\\]' },
  { open: '\\(', close: '\\)' },
]

export function mathPlugin(md: MarkdownIt) {
  // Before "escape", which would turn `\(` into a plain bracket.
  md.inline.ruler.before('escape', 'math_inline', (state, silent) => {
    const pair = PAIRS.find((p) => state.src.startsWith(p.open, state.pos))
    if (!pair) return false
    const from = state.pos + pair.open.length
    const to = state.src.indexOf(pair.close, from)
    if (to < 0 || to >= state.posMax || !state.src.slice(from, to).trim()) return false
    if (!silent) {
      const token = state.push('math_inline', 'math', 0)
      token.content = state.src.slice(from, to)
      token.meta = { display: pair.open !== '\\(' }
    }
    state.pos = to + pair.close.length
    return true
  })

  md.block.ruler.before('fence', 'math_block', (state, startLine, endLine, silent) => {
    const lineAt = (line: number) => state.src.slice(state.bMarks[line]! + state.tShift[line]!, state.eMarks[line]!).trimEnd()
    // Four spaces in is a code block.
    if (state.sCount[startLine]! - state.blkIndent >= 4) return false
    const first = lineAt(startLine)
    const pair = PAIRS.slice(0, 2).find((p) => first.startsWith(p.open))
    if (!pair) return false
    let line = startLine
    let text = first.slice(pair.open.length)
    const body: string[] = []
    for (;;) {
      const close = text.indexOf(pair.close)
      if (close >= 0) {
        // Words after the closing mark: this is a sentence with math in it, not a block.
        if (text.slice(close + pair.close.length).trim()) return false
        body.push(text.slice(0, close))
        break
      }
      body.push(text)
      if (++line >= endLine) return false
      text = lineAt(line)
    }
    if (silent) return true
    const token = state.push('math_block', 'math', 0)
    token.block = true
    token.content = body.join('\n').trim()
    token.map = [startLine, line + 1]
    state.line = line + 1
    return true
  })

  md.renderer.rules.math_inline = (tokens, i) => renderMath(tokens[i]!.content, tokens[i]!.meta.display)
  md.renderer.rules.math_block = (tokens, i) => `<div class="math-block">${renderMath(tokens[i]!.content, true)}</div>`
}
