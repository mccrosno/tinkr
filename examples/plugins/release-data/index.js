// An example of what a plugin can add to data cards: somewhere to read rows from, and a
// way of drawing them. Try this in a chat:
//
//   ```chart Fixes per release
//   from: sample:releases
//   type: lollipop
//   x: release
//   y: fixes
//   ```
//
// The card first shows what it wants to read, with a Run button: a plugin's source only
// runs when the user says so.

// A real source would ask a program or a service here (with the permissions for that).
const SOURCES = {
  releases: {
    columns: ['release', 'fixes', 'features'],
    rows: [
      ['1.0', 4, 12],
      ['1.1', 9, 7],
      ['1.2', 6, 3],
      ['1.3', 11, 2],
    ],
  },
}

const SVG = 'http://www.w3.org/2000/svg'

function make(tag, attributes, text) {
  const node = document.createElementNS(SVG, tag)
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value)
  if (text !== undefined) node.textContent = text
  return node
}

export function activate(api) {
  api.chat.registerDataSource({
    name: 'sample',
    // `rest` is what follows "sample:". The agent writes it, so look it up; never run it.
    async load(rest) {
      if (!Object.hasOwn(SOURCES, rest)) throw new Error(`There is no sample called "${rest}". Try: ${Object.keys(SOURCES).join(', ')}.`)
      return SOURCES[rest]
    },
  })

  api.chat.registerChartType({
    name: 'lollipop',
    draw(el, chart) {
      // The same x, y and color choices Tinkr's own line and bar charts make.
      const { labels, series } = chart.series()
      const values = series[0].values
      const most = Math.max(1, ...values.map((v) => v ?? 0))
      const [width, row, label] = [320, 24, 64]
      const root = make('svg', { viewBox: `0 0 ${width} ${labels.length * row}`, width: '100%', role: 'img', 'aria-label': `${series[0].name} by ${labels.length} values` })
      labels.forEach((name, i) => {
        const y = i * row + row / 2
        const value = values[i]
        const end = label + ((value ?? 0) / most) * (width - label - 40)
        // Colors are Tinkr's tokens, so the chart follows the theme.
        root.append(
          make('text', { x: 0, y: y + 4, style: 'fill: var(--tk-text-muted); font-size: 11px' }, name),
          make('line', { x1: label, y1: y, x2: end, y2: y, style: 'stroke: var(--tk-chart-1); stroke-width: 2' }),
          make('circle', { cx: end, cy: y, r: 5, style: 'fill: var(--tk-chart-1)' }),
          make('text', { x: end + 10, y: y + 4, style: 'fill: var(--tk-text); font-size: 11px' }, value === null ? '' : String(value)),
        )
      })
      el.append(root)
    },
  })
}
