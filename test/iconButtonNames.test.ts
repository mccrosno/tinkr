// Every button in Tinkr's Vue views has a name a screen reader can say and "Controls show"
// can print: an <IconButton> needs `label`, and a raw <button> with no words inside needs
// aria-label (or aria-labelledby). A title alone is not enough. docs/design/skins-3.1.0.md §6.2.
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { parse } from 'vue/compiler-sfc'

const ROOT = join(import.meta.dir, '..')
const SRC = join(ROOT, 'src')

// Node types from @vue/compiler-core.
const ELEMENT = 1
const TEXT = 2
const INTERPOLATION = 5
const ATTRIBUTE = 6
const DIRECTIVE = 7

interface Prop {
  type: number
  name: string
  value?: { content: string }
  arg?: { content?: string } | null
}
interface Node {
  type: number
  tag?: string
  content?: unknown
  props?: Prop[]
  children?: Node[]
  loc: { start: { line: number } }
}

function vueFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...vueFiles(path))
    else if (name.endsWith('.vue')) out.push(path)
  }
  return out
}

/** A static attribute or a bound one (`:name` / `v-bind:name`). */
const has = (node: Node, name: string) =>
  (node.props ?? []).some((p) => (p.type === ATTRIBUTE && p.name === name) || (p.type === DIRECTIVE && p.name === 'bind' && p.arg?.content === name))

/** `v-bind="object"`: anything could be in it, so it counts as naming the element. */
const spreads = (node: Node) => (node.props ?? []).some((p) => p.type === DIRECTIVE && p.name === 'bind' && !p.arg)

/** Words a screen reader would read inside: text, {{ }}, v-text or v-html anywhere below. */
function hasWords(node: Node): boolean {
  if ((node.props ?? []).some((p) => p.type === DIRECTIVE && (p.name === 'text' || p.name === 'html'))) return true
  for (const child of node.children ?? []) {
    if (child.type === TEXT && typeof child.content === 'string' && child.content.trim()) return true
    if (child.type === INTERPOLATION) return true
    // A <slot> passes the caller's content through, which may be words.
    if (child.type === ELEMENT && child.tag === 'slot') return true
    if (child.type === ELEMENT && hasWords(child)) return true
  }
  return false
}

/** Every problem in one file, as "file:line: what". */
export function check(file: string, source: string): string[] {
  const { descriptor } = parse(source, { filename: file })
  const ast = descriptor.template?.ast as unknown as Node | undefined
  if (!ast) return []
  const out: string[] = []
  const where = (node: Node) => `${file}:${node.loc.start.line}`
  const walk = (node: Node) => {
    if (node.type === ELEMENT) {
      if (node.tag === 'IconButton' && !has(node, 'label') && !spreads(node)) out.push(`${where(node)}: <IconButton> has no label`)
      if (node.tag === 'button' && !hasWords(node) && !has(node, 'aria-label') && !has(node, 'aria-labelledby') && !spreads(node)) {
        out.push(`${where(node)}: <button> has no words inside and no aria-label${has(node, 'title') ? ' (a title alone is not a name)' : ''}`)
      }
    }
    for (const child of node.children ?? []) walk(child)
  }
  walk(ast)
  return out
}

describe('button names', () => {
  test('every <IconButton> has a label, and every icon-only <button> an aria-label', () => {
    const problems = vueFiles(SRC).flatMap((path) => check(relative(ROOT, path), readFileSync(path, 'utf8')))
    expect(problems).toEqual([])
  })
  test('the check finds what it should', () => {
    const file = (template: string) => check('x.vue', `<template>${template}</template>`)
    expect(file('<IconButton icon="plus" />')).toHaveLength(1)
    expect(file('<IconButton icon="plus" label="New" />')).toEqual([])
    expect(file('<IconButton icon="plus" :label="name" />')).toEqual([])
    expect(file('<button title="Pull"><AppIcon :icon="i" /></button>')[0]).toContain('a title alone')
    expect(file('<button aria-label="Pull"><AppIcon :icon="i" /></button>')).toEqual([])
    expect(file('<button :aria-label="name"><svg /></button>')).toEqual([])
    expect(file('<button><AppIcon :icon="i" /><span>{{ name }}</span></button>')).toEqual([])
    expect(file('<button>Save</button>')).toEqual([])
    expect(file('<button />')).toHaveLength(1)
  })
})
