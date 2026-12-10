// Numbers for the screen, for the built-in cards. The `calc` block's formulas are read in
// calc.ts, by the data engine's parser.

/** A result for the screen: no trailing zeros, and a dash for a division by zero. */
export function formatNumber(n: number) {
  if (!Number.isFinite(n)) return '–'
  const digits = Math.abs(n) >= 100 ? 0 : Math.abs(n) >= 1 || n === 0 ? 2 : 4
  return n.toLocaleString('en-US', { maximumFractionDigits: digits })
}

/** A result with its unit: a currency sign goes in front ("-$5"), anything else after. */
export function withUnit(n: number, unit: string) {
  const number = formatNumber(n)
  if (!/^[$€£¥]$/.test(unit) || !Number.isFinite(n)) return `${number}${unit}`
  return number.startsWith('-') ? `-${unit}${number.slice(1)}` : `${unit}${number}`
}
