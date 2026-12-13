// tinkr-views.md for the plugins folder: every skin target, its contract version, the shape
// of the view-model a skin is given, its bundles and ports, and its example. Written from the
// contracts themselves (like tinkr-parts.md from PARTS), so it can't drift from the code.
// See docs/design/skins-3.1.0.md §7.1 step 6.

import { major, type ObjectShape, type Shape } from './contract'
import type { SkinRegistry } from './registry'

function shapeLines(shape: ObjectShape, depth: number): string[] {
  const pad = '  '.repeat(depth)
  const out: string[] = []
  for (const [name, f] of Object.entries(shape.fields)) {
    out.push(`${pad}- \`${name}\`: ${describe(f)}`)
    if (f.kind === 'object') out.push(...shapeLines(f, depth + 1))
    if (f.kind === 'list') out.push(...shapeLines(f.of, depth + 1))
  }
  return out
}

function describe(f: Shape): string {
  const maybe = 'nullable' in f && f.nullable ? ' or null' : ''
  switch (f.kind) {
    case 'enum':
      return `one of ${f.values.map((v) => `\`${v}\``).join(', ')}${maybe}`
    case 'bundle': {
      const notes = [f.required === false ? 'optional' : 'required', ...(f.action ? ['action: a `<button>` holding only `<tk-icon>`'] : [])]
      if (f.needs !== 'any') notes.push(`a ${f.needs} element`)
      return `bundle (${notes.join('; ')})`
    }
    case 'list':
      return 'list (repeat with `tk-for`, keyed by `key`) of:'
    case 'object':
      return `object${maybe}:`
    default:
      return `${f.kind}${maybe}`
  }
}

// In the example a bundle is its key (its attributes and listeners are Tinkr's business) and
// an icon its name.
function exampleValue(_k: string, v: unknown) {
  if (!v || typeof v !== 'object') return v
  if ('key' in v && 'needs' in v && 'on' in v) return `bundle ${String(v.key)}`
  if ('d' in v && 'name' in v && Object.keys(v).length === 2) return `icon ${String(v.name)}`
  return v
}

/** tinkr-views.md. `notice` says Tinkr wrote it (see authoring/write.ts). */
export function viewsDoc(registry: SkinRegistry, notice: string) {
  const sections = registry
    .targetIds()
    .sort()
    .map((id) => {
      const c = registry.target(id)!.contract
      const flags = [major(c.version) === '0' ? 'experimental: may change in any version' : null, c.protected ? 'protected: no static text, action buttons hold only icons, `base` and covering are refused' : null].filter(Boolean)
      const ports = [...(c.ports ?? []).map((p) => `\`${p}\``), ...(c.optionalPorts ?? []).map((p) => `\`${p}\` (optional)`)]
      return [
        `## \`${id}\` (contract ${c.version})`,
        '',
        ...(flags.length ? [`${flags.join('. ')}.`, ''] : []),
        ...(ports.length ? [`Ports: ${ports.join(', ')}.`, ''] : []),
        ...(c.minSize?.length ? [`At least 24×24 px: ${c.minSize.map((p) => `\`${p}\``).join(', ')}.`, ''] : []),
        'View-model:',
        '',
        ...shapeLines(c.vm, 0),
        '',
        '<details><summary>Example</summary>',
        '',
        '```json',
        JSON.stringify(c.example, exampleValue, 2),
        '```',
        '',
        '</details>',
      ].join('\n')
    })
  return `# Views skins can draw

<!-- ${notice} -->

A skin draws one of these targets another way: a template and CSS from a theme's \`skins\`,
or \`api.skins.register\` from a plugin (the guide's "Skins" section says how). Each target
gives its skin a view-model (VM) of plain values and *bundles*: \`data-tk-bind="path"\` puts a
bundle's attributes and listeners on an element, and a skin must place every required one.
\`api.skins.targets()\` and \`api.skins.check(skin)\` give the same at run time.

A skin names the contract's major version it was written for (\`contract: "1"\`); after a
major change it isn't used until it's updated. Major 0 is experimental.

${sections.join('\n\n')}
`
}
