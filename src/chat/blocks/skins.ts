// What `skin:` can name: card skins, which live in the general skin registry as colour-only
// skins for the target "card:*" (or "card:<type>" for one kind of card). Plugins add them with
// `api.chat.registerSkin`; Tinkr has none of its own, so a card follows the theme. A skin is the
// theme's colors changed for one card, with CSS of its own if wanted, which is held to the card
// like any `css:` section. A `skin:` line names one by its short name ("blood" finds
// "my-plugin.blood"); with no line, the user's or the theme's choice for the card applies.

import type { SkinDefinition } from '../../plugins/api'
import { colorDeclarations, colorRule } from '../../kit/skin/colors'
import { skinRegistry } from '../../kit/skin/registry'
import type { SkinDef } from '../../kit/skin/types'
import { blockNames, redrawBlock } from './registry'

/** The target every card skin is offered for. */
const ANY = 'card:*'
const isCard = (def: SkinDef) => def.target.startsWith('card:')
const cardSkins = () => skinRegistry.allSkins().filter(isCard)

/** The name a `skin:` line uses: what follows the plugin's name in the skin's id. */
const shortName = (def: SkinDef) => def.id.slice(def.id.lastIndexOf('.') + 1)
const named = (def: SkinDef, name: string) => def.id === name || def.id.endsWith(`.${name}`)

export const skinNames = () => [...new Set(cardSkins().map(shortName))]

export const skinCss = (name: string) => cardSkins().find((def) => named(def, name))?.css ?? ''

/** The rule that gives a card (and its hover card) a skin's colors. Throws on a value that isn't one. */
export const skinRule = ({ name, colors, font, scheme }: SkinDefinition) => colorRule(`[data-tk-skin="${name}"]`, { colors, font, scheme })

/**
 * The skin a card wears: the one its `skin:` line names, else what the user or the theme
 * chose for this kind of card. Null for the theme's own look (and always in safe mode).
 * The name is the short one the card's frame carries as `data-tk-skin`.
 */
export function cardSkin(type: string | undefined, name: string, el?: Element | null): { name: string; css: string } | null {
  const targets = type ? [`card:${type}`, ANY] : [ANY]
  const def = skinRegistry.resolveOpen(targets, { el, instance: name }, named)
  return def && { name: shortName(def), css: def.css ?? '' }
}

// The colors of every card skin sit in one style sheet, so a frame only needs data-tk-skin.
let sheet: HTMLStyleElement | null = null
function writeSheet() {
  if (typeof document === 'undefined') return
  const rules = cardSkins().flatMap((def) => {
    try {
      return [colorRule(`[data-tk-skin="${shortName(def)}"]`, def)]
    } catch {
      return []
    }
  })
  if (!sheet) document.head.append((sheet = document.createElement('style')))
  sheet.textContent = rules.join('\n')
}

skinRegistry.onDidChange((targets) => {
  if (![...targets].some((t) => t.startsWith('card:'))) return
  writeSheet()
  blockNames().forEach(redrawBlock)
})

/** `api.chat.registerSkin`: offers a colour-only card skin as "<plugin>.<name>". */
export function registerSkin(plugin: string, def: SkinDefinition) {
  if (!/^[a-z][a-z0-9-]{1,29}$/.test(def.name)) throw new Error(`"${def.name}" can't name a skin: use lowercase letters, digits and "-"`)
  if (skinNames().includes(def.name)) throw new Error(`there is already a "${def.name}" skin`)
  if (def.css !== undefined && typeof def.css !== 'string') throw new Error("a skin's css is text")
  colorDeclarations(def)
  return {
    dispose: skinRegistry.register({
      id: `${plugin}.${def.name}`,
      target: ANY,
      provider: `plugin ${plugin}`,
      colors: def.colors,
      font: def.font,
      scheme: def.scheme,
      css: def.css,
    }),
  }
}
