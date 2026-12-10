// A card's table as CSV, for "Copy data as CSV", saving and chat export.

import { formatValue, type Value } from '../../../shared/data/table'

/**
 * A cell that a spreadsheet won't run: text starting with =, +, -, @, a tab or a return is
 * a formula to Excel, so it gets a leading apostrophe. Numbers and dates are left alone.
 */
function cell(value: unknown): string {
  let text = typeof value === 'string' ? value : formatValue((value ?? null) as Value)
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function toCsv(table: { columns: string[]; rows: unknown[][] }): string {
  return [table.columns, ...table.rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'
}
