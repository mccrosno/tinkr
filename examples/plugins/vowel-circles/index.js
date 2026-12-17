// Vowel circles: a ring drawn over every vowel, with your own SVG element.
//
// The mark (a class) can only style the characters. A widget is an element of your own placed
// between characters: here a zero-width box holding an absolutely positioned SVG, so the ring
// sits over the vowel without moving the text.

const VOWELS = /[aeiou]/gi

/** @param {import('../tinkr-api').TinkrApi} api */
export function activate(api) {
  let on = true

  api.styles.add(`
    .vowel-ring { position: relative; display: inline-block; width: 0; height: 0; vertical-align: baseline; pointer-events: none; }
    .vowel-ring svg { position: absolute; left: 0; top: -1.15em; width: 1ch; height: 1.5em; overflow: visible; }
    .vowel-ring circle { fill: none; stroke: var(--tk-accent); stroke-width: 1.4; }
  `)

  const make = () => {
    const box = document.createElement('span')
    box.className = 'vowel-ring'
    box.innerHTML = '<svg viewBox="0 0 10 15" preserveAspectRatio="none"><circle cx="5" cy="8" r="4.6"/></svg>'
    return box
  }

  const decorator = api.editor.registerDecorator({
    id: 'vowels',
    decorate({ ranges, text }) {
      if (!on) return []
      const marks = []
      for (const { from, to } of ranges) {
        for (const m of text(from, to).matchAll(VOWELS)) {
          marks.push({ from: from + m.index, widget: { create: make, key: 'ring', side: -1 } })
        }
      }
      return marks
    },
  })

  api.commands.register({
    id: 'toggle',
    title: 'Vowel circles: toggle',
    run() {
      on = !on
      decorator.refresh()
    },
  })
}
