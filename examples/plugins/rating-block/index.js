// A reply block of your own. Claude is told about it with each message, and a reply's
//
//   ```rating Libraries
//   KaTeX | 5 | Fast, no setup
//   ```
//
// is drawn here instead of shown as code.

export function activate(api) {
  api.chat.registerBlock({
    name: 'rating',
    title: 'Ratings',
    claude: 'Scores out of five. One line per thing: name | score 0-5 | short reason.',
    render(el, block) {
      for (const line of block.source.split('\n').filter((l) => l.trim())) {
        const [name, score, why = ''] = line.split('|').map((cell) => cell.trim())
        const stars = Number(score)
        // Throwing shows the message above the block's source.
        if (!(stars >= 0 && stars <= 5)) throw new Error(`"${line}" needs a score from 0 to 5`)
        const row = el.appendChild(document.createElement('div'))
        row.className = 'rating-block-row'
        // textContent, never innerHTML: the text is Claude's.
        for (const text of [name, '★'.repeat(Math.round(stars)) + '☆'.repeat(5 - Math.round(stars)), why]) {
          row.appendChild(document.createElement('span')).textContent = text
        }
      }
    },
  })
  // Theme tokens, so it follows whatever look is on.
  api.styles.add(`
    .rating-block-row { display: flex; flex-wrap: wrap; gap: 4px 12px; padding: 3px 0; }
    .rating-block-row span:nth-child(2) { color: var(--tk-accent); }
    .rating-block-row span:nth-child(3) { color: var(--tk-text-muted); }
  `)
}
