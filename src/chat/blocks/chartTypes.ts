// What `type:` in a `chart` block can name. Built-in types and plugins' register the same
// way (`api.chat.registerChartType`); the last one registered for a name draws it, so a
// plugin can replace a built-in type and removing it brings that one back.

import type { ChartTypeDefinition } from '../../plugins/api'
import { chartTypeName } from './chartModel'
import { redrawBlock } from './registry'

/** One or two words of lowercase letters, digits and "-". */
const NAME = /^[a-z][a-z0-9-]{0,29}( [a-z][a-z0-9-]{0,29})?$/

const byName = new Map<string, { plugin: string; def: ChartTypeDefinition }[]>()

export function registerChartType(plugin: string, def: ChartTypeDefinition) {
  if (!NAME.test(def.name) || chartTypeName(def.name) !== def.name) throw new Error(`"${def.name}" can't name a chart type: use lowercase letters, digits and "-", one or two words`)
  if (typeof def.draw !== 'function') throw new Error(`the "${def.name}" chart type needs a draw function`)
  const odd = def.options?.find((o) => !/^[a-z]+$/.test(o))
  if (odd !== undefined) throw new Error(`"${odd}" can't name a chart line: use lowercase letters`)
  const entry = { plugin, def }
  byName.set(def.name, [...(byName.get(def.name) ?? []), entry])
  redrawBlock('chart')
  return {
    dispose() {
      const left = (byName.get(def.name) ?? []).filter((x) => x !== entry)
      if (left.length) byName.set(def.name, left)
      else byName.delete(def.name)
      redrawBlock('chart')
    },
  }
}

export const chartTypeFor = (name: string) => byName.get(name)?.at(-1)

export const chartTypeNames = () => [...byName.keys()]
