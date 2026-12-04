// Arithmetic for the `calc` block. A formula comes from a reply, so it is read here rather
// than run as code: numbers, the slider ids, + - * / % ^, brackets and a few functions.

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  abs: Math.abs,
  ceil: Math.ceil,
  floor: Math.floor,
  round: Math.round,
  sqrt: Math.sqrt,
  log: Math.log,
  log10: Math.log10,
  exp: Math.exp,
  pow: Math.pow,
  min: Math.min,
  max: Math.max,
}

const TOKEN = /\s*(\d+(?:\.\d+)?|[A-Za-z_]\w*|[-+*/%^(),])/y

function tokens(formula: string) {
  const out: string[] = []
  const text = formula.trim()
  TOKEN.lastIndex = 0
  while (TOKEN.lastIndex < text.length) {
    const m = TOKEN.exec(text)
    if (!m) throw new Error(`The formula "${formula}" has something that isn't arithmetic.`)
    out.push(m[1]!)
  }
  return out
}

/** Read a formula once; the result works out its value for a set of slider values. */
export function compileFormula(formula: string, names: string[]): (values: Record<string, number>) => number {
  type Node = (v: Record<string, number>) => number
  const list = tokens(formula)
  let at = 0
  let depth = 0
  const fail = (why: string): never => {
    throw new Error(`The formula "${formula}" ${why}.`)
  }
  const expect = (token: string) => (list[at++] === token ? undefined : fail(`is missing "${token}"`))

  function sum(): Node {
    if (++depth > 40) fail('is nested too deeply')
    let left = product()
    while (list[at] === '+' || list[at] === '-') {
      const op = list[at++]
      const a = left
      const b = product()
      left = op === '+' ? (v) => a(v) + b(v) : (v) => a(v) - b(v)
    }
    depth--
    return left
  }
  function product(): Node {
    let left = signed()
    while (list[at] === '*' || list[at] === '/' || list[at] === '%') {
      const op = list[at++]
      const a = left
      const b = signed()
      left = op === '*' ? (v) => a(v) * b(v) : op === '/' ? (v) => a(v) / b(v) : (v) => a(v) % b(v)
    }
    return left
  }
  // A minus applies to the whole power: -2^2 is -4.
  function signed(): Node {
    if (list[at] === '-') {
      at++
      const inner = signed()
      return (v) => -inner(v)
    }
    return power()
  }
  function power(): Node {
    const base = atom()
    if (list[at] !== '^') return base
    at++
    const exponent = signed()
    return (v) => base(v) ** exponent(v)
  }
  function atom(): Node {
    const token = list[at++]
    if (token === undefined) return fail('ends too soon')
    if (token === '(') {
      const inner = sum()
      expect(')')
      return inner
    }
    if (/^\d/.test(token)) {
      const n = Number(token)
      return () => n
    }
    if (list[at] === '(') {
      const fn = Object.hasOwn(FUNCTIONS, token) ? FUNCTIONS[token]! : fail(`uses "${token}", which isn't a function here`)
      at++
      const args = [sum()]
      while (list[at] === ',') {
        at++
        args.push(sum())
      }
      expect(')')
      return (v) => fn(...args.map((a) => a(v)))
    }
    if (!names.includes(token)) return fail(`uses "${token}", which no slider defines`)
    return (v) => v[token]!
  }

  const root = sum()
  if (at < list.length) fail(`has "${list[at]}" where it should have ended`)
  return root
}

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
