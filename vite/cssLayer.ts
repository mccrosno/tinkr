// A PostCSS plugin that puts all of Tinkr's bundled CSS (ours, dockview's, xterm.js's)
// in one cascade layer, `@layer tinkr`. Styles outside any layer beat layered ones
// however specific the selectors are, so a theme or a plugin can restyle a part with
// `[data-tk-part~="chat.send"] { ... }` instead of out-specifying Vue's scoped styles.
//
// Text imported with `?raw` (the plugin authoring kit) doesn't go through PostCSS.
// CSS that a library adds at run time (CodeMirror, xterm.js) isn't layered either.

import type { Plugin } from 'postcss'

export const LAYER = 'tinkr'

export function cssLayer(): Plugin {
  return {
    postcssPlugin: 'tinkr-layer',
    // After the other plugins (Vue's scoped styles among them) are done with the file.
    OnceExit(root, { AtRule }) {
      if (!root.nodes?.length) return
      // A file can come through twice (Vue's compiler, then Vite's own pass).
      if (root.nodes.some((n) => n.type === 'atrule' && n.name === 'layer' && n.params === LAYER && n.nodes)) return
      const layer = new AtRule({ name: 'layer', params: LAYER, source: root.source })
      // `@charset` and `@import` have to stay at the top level.
      const inside = root.nodes.filter((n) => !(n.type === 'atrule' && (n.name === 'charset' || n.name === 'import')))
      if (!inside.length) return
      layer.append(inside)
      root.append(layer)
    },
  }
}
