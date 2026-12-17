// Named folds: what the grey chip says where you folded a block.
//
// The editor does the folding (the caret in the margin, Ctrl+Shift+[). A fold label only chooses the
// words on the chip. It is asked once, when you fold, and returning null leaves the editor's own
// "⋯ 4 lines".
//
// A fold hides what is inside the braces, so the name has to come from the line before it:
// `from` is where the hidden text starts, right after the `{`.

/** @param {import('../tinkr-api').TinkrApi} api */
export function activate(api) {
  api.styles.add(`.named-folds-chip { font-style: italic; }`)

  api.editor.registerFoldLabel({
    id: 'names',
    languages: ['javascript', 'typescript'],
    label({ from, to, lines, text }) {
      const head = text(Math.max(0, from - 200), from).split('\n').pop().trim()

      // import {   a,  b,  c  } from 'x'   ->   { a, b, c }
      if (/\bimport\s*(?:type\s*)?{$/.test(head)) {
        const names = text(from, to).split(',').map((n) => n.trim()).filter(Boolean)
        if (names.length) {
          const shown = names.slice(0, 4).join(', ') + (names.length > 4 ? ', …' : '')
          return { text: `{ ${shown} }`, title: `${names.length} imports. Click to unfold.`, className: 'named-folds-chip' }
        }
      }

      // function name(...) {   or   const name = (...) => {   ->   name · 12 lines
      const fn = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)/.exec(head) ?? /^(?:export\s+)?(?:const|let)\s+([\w$]+)\s*=/.exec(head)
      if (fn) return { text: `${fn[1]}  ·  ${lines} lines`, className: 'named-folds-chip' }

      return null
    },
  })
}
