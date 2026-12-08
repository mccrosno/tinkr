// Tinkr's own themes and their settings. The "themes" built-in plugin lists every setting
// as it would in a plugin.json (keys are "<theme id>.<name>"), reads them with
// `api.settings` and updates a theme with its handle's `set`. A setting at its default
// changes nothing, so an untouched theme is exactly the theme as designed.
// No DOM or asset imports here, so it can be tested.

import type { PluginSetting, ThemeDefinition } from '../plugins/api'

type Kind = ThemeDefinition['kind']
type Value = boolean | string | number
export type Get = (key: string) => unknown

/** The shapes in styles/tokens.css, which a theme has unless it says otherwise (a test checks). */
export const BASE_SHAPE = { gap: 8, corners: 14 }

type Shape = { gap?: number; corners?: number; controls?: 'pill' | 'rounded' | 'square'; density?: 'comfortable' | 'compact' }

const CONTROL_RADIUS = { pill: '999px', rounded: '8px', square: '3px' }
const DENSITY = {
  comfortable: { 'control-height': '30px', 'row-padding': '6px' },
  compact: { 'control-height': '26px', 'row-padding': '4px' },
}

/** Accent colors by name: [accent, hover, text on it, the user's bubble]. */
const ACCENTS: Record<'dark' | 'light', Record<string, [string, string, string, string]>> = {
  dark: {
    coral: ['#d97757', '#e48a6c', '#1d0f0a', '#3a2a24'],
    blue: ['#58a6ff', '#79b8ff', '#04121f', '#16304d'],
    mint: ['#6fe0ad', '#8ee8c0', '#06150e', '#173328'],
    violet: ['#b49af0', '#c6b2f5', '#171029', '#322951'],
    amber: ['#e0b45c', '#eac477', '#1b1204', '#38301c'],
    rose: ['#ee86a8', '#f39dba', '#200a12', '#3d2430'],
  },
  light: {
    coral: ['#c2613f', '#ad5333', '#ffffff', '#f3e3da'],
    blue: ['#2667b8', '#1f569b', '#ffffff', '#dce8f6'],
    mint: ['#1f7a55', '#196446', '#ffffff', '#d9eee4'],
    violet: ['#7050c0', '#5f42a8', '#ffffff', '#e8e1f7'],
    amber: ['#8f6200', '#775200', '#ffffff', '#f5e9cc'],
    rose: ['#b83e6a', '#9d3359', '#ffffff', '#f7dee7'],
  },
}

const title = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

interface Own {
  setting: PluginSetting
  /** Change the theme for a value that isn't the default. */
  apply: (def: ThemeDefinition, value: Value) => void
}

const tokens = (def: ThemeDefinition, more: Record<string, string>) => (def.tokens = { ...def.tokens, ...more })

function accent(kind: 'dark' | 'light', standard: string): Own {
  return {
    setting: { key: 'accent', label: 'Accent color', type: 'select', default: standard, options: Object.keys(ACCENTS[kind]).map((value) => ({ value, label: title(value) })) },
    apply(def, value) {
      const [color, hover, on, bubble] = ACCENTS[kind][value as string]
      tokens(def, { accent: color, 'accent-hover': hover, 'on-accent': on, 'user-bubble': bubble, focus: `${color}80`, selection: `${color}33` })
    },
  }
}

const toggle = (key: string, label: string, standard: boolean, apply: (def: ThemeDefinition) => void, description?: string): Own => ({
  setting: { key, label, type: 'boolean', default: standard, ...(description ? { description } : {}) },
  apply,
})

const percent = (key: string, label: string, standard: number, apply: (def: ThemeDefinition, amount: number) => void): Own => ({
  setting: { key, label, type: 'number', default: standard, min: 0, max: 100, step: 5, description: 'In percent.' },
  apply: (def, value) => apply(def, (value as number) / 100),
})

const pictureStrength = percent('picture', 'Picture strength', 100, (def, amount) => (def.background = { ...def.background!, opacity: amount }))

interface Entry {
  def: ThemeDefinition
  shape?: Shape
  own?: Own[]
}

function entries(pictures: { dusk: string; paper: string }): Entry[] {
  // Refined: flatter, with squarer controls and underlined tabs instead of outlined cards.
  const flat = { 'card-border': 'transparent', 'tab-radius': '0', 'tab-line': 'var(--tk-accent)' }
  return [
    // Tinkr's two color sets, following the OS or fixed.
    { def: { id: 'system', name: 'System', kind: 'system' } },
    {
      def: { id: 'tinkr-dark', name: 'Tinkr Dark', kind: 'dark' },
      own: [
        accent('dark', 'coral'),
        toggle('black', 'Black background', false, (def) => tokens(def, { window: '#000000', bg: '#050506', surface: '#0c0d0f', 'surface-2': '#17181c', 'code-bg': '#000000' })),
      ],
    },
    { def: { id: 'tinkr-light', name: 'Tinkr Light', kind: 'light' }, own: [accent('light', 'coral')] },
    {
      // Only tokens: a cool blue variant of the dark set.
      def: {
        id: 'midnight',
        name: 'Midnight',
        kind: 'dark',
        tokens: {
          window: '#06090d',
          bg: '#0d1117',
          surface: '#131a24',
          'surface-2': '#1a2330',
          border: '#263242',
          'text-muted': '#8b98a9',
          accent: '#58a6ff',
          'accent-hover': '#79b8ff',
          'on-accent': '#04121f',
          'user-bubble': '#16304d',
          'code-bg': '#0a0e14',
          focus: '#58a6ff80',
          selection: '#58a6ff33',
          'syntax-keyword': '#ff7b72',
          'syntax-function': '#d2a8ff',
        },
      },
      own: [accent('dark', 'blue')],
    },
    // Two themes that change shape as well as color, using nothing but tokens.
    {
      def: {
        id: 'refined',
        name: 'Refined',
        kind: 'dark',
        tokens: { ...flat, gap: '6px', 'radius-card': '10px', radius: '8px', 'radius-control': '8px', 'tab-bg-active': 'transparent' },
      },
      shape: { gap: 6, corners: 10, controls: 'rounded' },
      own: [
        toggle('underline', 'Line under the front tab', true, (def) => tokens(def, { 'tab-line': 'transparent', 'tab-bg-active': 'var(--tk-surface-2)' })),
        toggle('outlines', 'Outlines around panels', false, (def) => tokens(def, { 'card-border': 'var(--tk-border)' })),
      ],
    },
    {
      // Console: dense, nearly square, with a mint accent.
      def: {
        id: 'console',
        name: 'Console',
        kind: 'dark',
        tokens: {
          ...flat,
          gap: '1px',
          'radius-card': '0px',
          radius: '3px',
          'radius-sm': '3px',
          'radius-control': '3px',
          'control-height': '26px',
          'row-padding': '4px',
          window: '#24272c',
          bg: '#101215',
          surface: '#16191d',
          'surface-2': '#1f2328',
          accent: '#6fe0ad',
          'accent-hover': '#8ee8c0',
          'on-accent': '#06150e',
          'user-bubble': '#173328',
          focus: '#6fe0ad80',
          selection: '#6fe0ad33',
        },
      },
      shape: { gap: 1, corners: 0, controls: 'square', density: 'compact' },
      own: [accent('dark', 'mint'), toggle('mono', 'Monospace everywhere', false, (def) => tokens(def, { font: 'var(--tk-font-mono)' }))],
    },
    {
      // An evening gradient behind slightly see-through panels.
      def: {
        id: 'dusk',
        name: 'Dusk',
        kind: 'dark',
        tokens: {
          window: '#1b1622',
          bg: '#1a1822',
          surface: '#242030',
          'surface-2': '#332c40',
          border: '#ffffff1c',
          // The violet of the picture, in place of Tinkr's coral.
          accent: '#b49af0',
          'accent-hover': '#c6b2f5',
          'on-accent': '#171029',
          'user-bubble': '#322951',
          focus: '#b49af080',
          selection: '#b49af033',
        },
        background: { image: pictures.dusk, size: 'cover' },
        translucency: 0.2,
      },
      own: [
        pictureStrength,
        {
          setting: { key: 'blur', label: 'Blur behind panels', type: 'number', default: 0, min: 0, max: 40, step: 2, description: 'In pixels.' },
          apply: (def, value) => (def.blur = value as number),
        },
      ],
    },
    {
      // A light, tiled pattern, slightly see-through panels, no blur.
      def: {
        id: 'paper',
        name: 'Paper',
        kind: 'light',
        tokens: { bg: '#f4f1ea', surface: '#fbfaf6', 'surface-2': '#ece8de', border: '#d9d3c4' },
        background: { image: pictures.paper, size: 'tile' },
        translucency: 0.2,
      },
      own: [accent('light', 'coral'), pictureStrength],
    },
    {
      // The desktop, frosted, behind see-through panels. Code and the terminal stay more solid.
      def: {
        id: 'glass',
        name: 'Glass',
        kind: 'dark',
        tokens: { window: '#0b0c0f', bg: '#14151a', surface: '#1d1f26', 'surface-2': '#2a2d36', border: '#3a3e4a', 'code-bg': '#0e0f13' },
        backdrop: 'acrylic',
        translucency: 0.55,
        windowTranslucency: 0.6,
        panelTranslucency: { editor: 0.3, terminal: 0.4 },
      },
      own: [accent('dark', 'coral'), toggle('solidCode', 'Keep the editor and terminal more solid', true, (def) => (def.panelTranslucency = {}))],
    },
  ]
}

/** The settings every theme has, with this theme's own defaults. */
function shared(shape: Shape = {}): Own[] {
  const { gap = BASE_SHAPE.gap, corners = BASE_SHAPE.corners, controls = 'pill', density = 'comfortable' } = shape
  const pixels = (key: string, label: string, standard: number, token: string): Own => ({
    setting: { key, label, type: 'number', default: standard, min: 0, max: 24, step: 1, description: 'In pixels.' },
    apply: (def, value) => tokens(def, { [token]: `${value}px` }),
  })
  const select = (key: string, label: string, standard: string, options: [string, string][], apply: Own['apply']): Own => ({
    setting: { key, label, type: 'select', default: standard, options: options.map(([value, text]) => ({ value, label: text })) },
    apply,
  })
  return [
    pixels('gap', 'Gap between panels', gap, 'gap'),
    pixels('corners', 'Panel corner rounding', corners, 'radius-card'),
    select('controls', 'Button shape', controls, [['pill', 'Pill'], ['rounded', 'Rounded'], ['square', 'Square']], (def, v) =>
      tokens(def, { 'radius-control': CONTROL_RADIUS[v as keyof typeof CONTROL_RADIUS] }),
    ),
    select('density', 'Spacing', density, [['comfortable', 'Comfortable'], ['compact', 'Compact']], (def, v) => tokens(def, DENSITY[v as keyof typeof DENSITY])),
    select('nav', 'Side bar', 'stacked', [['stacked', 'Labelled, above Chats'], ['rail', 'A strip of icons']], (def, v) => tokens(def, { nav: v as string })),
  ]
}

export interface BuiltInTheme {
  id: string
  name: string
  kind: Kind
  /** As they go in the plugin's `settings`: keys are "<id>.<name>". */
  settings: PluginSetting[]
  /** The theme with the user's settings applied. */
  build(get: Get): ThemeDefinition
}

export function builtInThemes(pictures: { dusk: string; paper: string }): BuiltInTheme[] {
  return entries(pictures).map(({ def, shape, own = [] }) => {
    const all = [...own, ...shared(shape)]
    return {
      id: def.id,
      name: def.name,
      kind: def.kind,
      settings: all.map(({ setting }) => ({ ...setting, key: `${def.id}.${setting.key}` })),
      build(get) {
        const next = { ...def }
        for (const { setting, apply } of all) {
          const value = get(`${def.id}.${setting.key}`) as Value | undefined
          if (value !== undefined && value !== setting.default) apply(next, value)
        }
        return next
      },
    }
  })
}
