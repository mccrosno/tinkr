// This test lives beside the plugin because both belong to the build's TypeScript project
// (tsconfig.node.json), which the app's project can't import from.

import { describe, expect, test } from 'bun:test'
import postcss from 'postcss'
import { cssLayer } from './cssLayer'

const wrap = (css: string, times = 1) => {
  const plugins = Array.from({ length: times }, () => cssLayer())
  return postcss(plugins).process(css, { from: undefined }).css.replace(/\s+/g, ' ')
}

describe('cascade layer', () => {
  test('all rules, media queries and keyframes go in the layer', () => {
    const out = wrap('.a { color: red } @media (x) { .b { color: blue } } @keyframes k { to { opacity: 0 } }')
    expect(out).toStartWith('@layer tinkr {')
    expect(out.match(/@layer/g)).toHaveLength(1)
    expect(out).toContain('@keyframes k')
    expect(out.trim()).toEndWith('}')
  })

  test('@import and @charset stay outside', () => {
    const out = wrap('@charset "utf-8"; @import "x.css"; .a { color: red }')
    expect(out.indexOf('@import')).toBeLessThan(out.indexOf('@layer'))
    expect(wrap('@import "x.css";')).not.toContain('@layer')
  })

  test('a file that comes through twice is wrapped once', () => {
    expect(wrap('.a { color: red }', 2).match(/@layer/g)).toHaveLength(1)
    expect(wrap('')).toBe('')
  })
})
