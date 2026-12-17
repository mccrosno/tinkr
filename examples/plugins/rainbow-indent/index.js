// Rainbow indent: each level of leading spaces gets its own faint color.
//
// A decorator is asked for the lines on screen after every edit or scroll and answers with
// the stretches to mark. The colors live in a stylesheet (`api.styles`); the decorator only
// names the class.

const COLORS = ['#ff5f56', '#ffbd2e', '#27c93f', '#2fb7ff', '#8b7bff', '#ff6bd6']
const INDENT = 2 // columns per level; tabs count as one level

/** @param {import('../tinkr-api').TinkrApi} api */
export function activate(api) {
  const style = api.styles.add('')

  function paint() {
    const strength = Number(api.settings.get('strength')) || 14
    style.set(COLORS.map((c, i) => `.rainbow-indent-${i} { background: color-mix(in srgb, ${c} ${strength}%, transparent); }`).join('\n'))
  }
  paint()

  const decorator = api.editor.registerDecorator({
    id: 'indent',
    decorate({ ranges, text }) {
      const marks = []
      for (const { from, to } of ranges) {
        let pos = from
        for (const line of text(from, to).split('\n')) {
          const lead = /^[ \t]*/.exec(line)[0]
          // One mark per level: two spaces, or one tab.
          let level = 0
          for (let i = 0; i < lead.length; ) {
            const width = lead[i] === '\t' ? 1 : Math.min(INDENT, lead.length - i)
            if (width === INDENT || lead[i] === '\t') {
              marks.push({ from: pos + i, to: pos + i + width, className: `rainbow-indent-${level % COLORS.length}` })
              level++
            }
            i += width
          }
          pos += line.length + 1
        }
      }
      return marks
    },
  })

  api.settings.onDidChange((key) => {
    if (key === 'strength') {
      paint()
      decorator.refresh()
    }
  })
}
