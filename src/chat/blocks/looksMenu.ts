// What a card's looks menu offers and what choosing does, with no DOM: a skin, and a slider
// for every strength or size its style lines mention. What the user picks wins over the
// card's own lines, and is kept with the card.

import { settingsOf, type StyleRule, type Styling } from './styling'

export interface SavedLooks {
  /** '' for no skin. Absent: whatever the card says. */
  skin?: string
  /** By slider id. */
  amounts?: Record<string, number>
  /** A card template's settings, by key. */
  params?: Record<string, boolean | string | number>
  /** A card template's sound is off. */
  muted?: boolean
}

export interface Slider {
  id: string
  label: string
  min: number
  max: number
  step: number
  value: number
  /** Words for the steps, for a speed. */
  words?: string[]
}

const SPEEDS = ['slow', 'normal', 'fast']

const RANGES: Record<string, [number, number, number]> = {
  glow: [0, 100, 5],
  shadow: [0, 100, 5],
  opacity: [0, 100, 5],
  width: [0, 10, 0.5],
  thickness: [0, 10, 0.5],
  corner: [0, 30, 1],
  size: [11, 32, 1],
  padding: [0, 40, 1],
  gap: [0, 40, 1],
  pulse: [0, 2, 1],
  animate: [0, 2, 1],
  enter: [0, 2, 1],
}
const SPEEDED = ['pulse', 'animate', 'enter']
const STRENGTH = /^(soft|gentle|strong|\d+(\.\d+)?)$/i

/** A setting's amount as a number on its slider. */
function amountOf(key: string, value: string): number {
  if (SPEEDED.includes(key)) return Math.max(0, SPEEDS.indexOf(value || 'normal'))
  if (key === 'glow' || key === 'shadow') {
    const word = value.split(/\s+/).find((w) => STRENGTH.test(w))?.toLowerCase()
    return word === undefined ? 40 : word === 'strong' ? 80 : word === 'soft' || word === 'gentle' ? 25 : Number(word)
  }
  if (value === 'thin') return 1
  if (value === 'thick') return 4
  return Number(value.replace(/px$/, ''))
}

function withAmount(key: string, value: string, amount: number): string {
  if (SPEEDED.includes(key)) return amount === 1 ? '' : SPEEDS[amount]!
  if (key === 'glow' || key === 'shadow') return [amount, ...value.split(/\s+/).filter((w) => w && !STRENGTH.test(w))].join(' ')
  return String(amount)
}

const called = (rule: StyleRule) =>
  rule.target === 'rows' ? `Rows where ${rule.where}` : `${rule.target.charAt(0).toUpperCase()}${rule.target.slice(1)}${rule.names.length ? ` ${rule.names.join(' → ')}` : ''}`

export function slidersFor(rules: StyleRule[], saved: SavedLooks = {}): Slider[] {
  return rules.flatMap((rule, r) =>
    settingsOf(rule).flatMap(([key, value]): Slider[] => {
      if (!Object.hasOwn(RANGES, key)) return []
      const [min, max, step] = RANGES[key]!
      const id = `${r}.${key}`
      const kept = saved.amounts?.[id]
      const now = typeof kept === 'number' && kept >= min && kept <= max ? kept : amountOf(key, value)
      const speed = SPEEDED.includes(key)
      return [{ id, label: `${called(rule)}: ${key}${speed ? ' speed' : ''}`, min, max, step, value: now, ...(speed ? { words: SPEEDS } : {}) }]
    }),
  )
}

/** The card's styling with what the user chose put over it. `skins` are those there are now. */
export function adjust(styling: Styling, saved: SavedLooks | null, skins: string[]): Styling {
  if (!saved) return styling
  const skin = saved.skin !== undefined && (saved.skin === '' || skins.includes(saved.skin)) ? saved.skin : styling.skin
  const sliders = new Map(slidersFor(styling.rules, saved).map((s) => [s.id, s.value]))
  const rules = styling.rules.map((rule, r) => ({
    ...rule,
    settings: settingsOf(rule)
      .map(([key, value]) => {
        const chosen = saved.amounts?.[`${r}.${key}`] === undefined ? undefined : sliders.get(`${r}.${key}`)
        return `${key} ${chosen === undefined ? value : withAmount(key, value, chosen)}`.trim()
      })
      .join(', '),
  }))
  return { ...styling, skin, rules }
}
