// Click a table's heading in a reply to sort its rows by that column; again to reverse.

/** Numbers by value ("12 days" after "2 days"), words by the alphabet. */
export function compareCells(a: string, b: string) {
  const number = (s: string) => Number.parseFloat(s.replace(/[$,\s]/g, ''))
  const [x, y] = [number(a), number(b)]
  if (Number.isFinite(x) && Number.isFinite(y) && x !== y) return x - y
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}

export function sortByHeading(heading: HTMLTableCellElement) {
  const table = heading.closest('table')
  const body = table?.tBodies[0]
  if (!table || !body) return
  const column = heading.cellIndex
  const ascending = heading.getAttribute('aria-sort') !== 'ascending'
  for (const cell of heading.parentElement!.children) cell.removeAttribute('aria-sort')
  heading.setAttribute('aria-sort', ascending ? 'ascending' : 'descending')
  const text = (row: HTMLTableRowElement) => row.cells[column]?.textContent?.trim() ?? ''
  const rows = [...body.rows].sort((a, b) => (ascending ? 1 : -1) * compareCells(text(a), text(b)))
  body.append(...rows)
}
