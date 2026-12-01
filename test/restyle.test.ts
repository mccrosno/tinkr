// Restyling: plugins' stylesheets and token overrides, and the list of named parts.
// (The cascade layer around Tinkr's CSS is tested in vite/cssLayer.test.ts.)

import { beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { PARTS, partsDoc } from '../src/ui/parts'
import { StyleSheets, type StyleDocument } from '../src/ui/styleSheets'
import { usePluginStyles } from '../src/stores/pluginStyles'

/** The document's head as a list of elements. */
class FakeHead {
  children: FakeStyle[] = []
  append(el: FakeStyle) {
    el.head = this
    this.children.push(el)
  }
  insertBefore(el: FakeStyle, before: FakeStyle) {
    el.head = this
    this.children.splice(this.children.indexOf(before), 0, el)
  }
}
class FakeStyle {
  textContent: string | null = ''
  attributes: Record<string, string> = {}
  head: FakeHead | null = null
  setAttribute(name: string, value: string) {
    this.attributes[name] = value
  }
  remove() {
    this.head?.children.splice(this.head.children.indexOf(this), 1)
  }
}

describe('plugin stylesheets', () => {
  let head: FakeHead
  let changes: number
  let sheets: StyleSheets<FakeStyle>
  beforeEach(() => {
    head = new FakeHead()
    changes = 0
    const doc: StyleDocument<FakeStyle> = { createElement: () => new FakeStyle(), head }
    sheets = new StyleSheets(() => doc, () => changes++)
  })
  const texts = () => head.children.map((s) => s.textContent)

  test('kept in order of plugin name, however they were added', () => {
    sheets.add('zeta', 'z1')
    const alpha = sheets.add('alpha', 'a1')
    sheets.add('mid', 'm1')
    sheets.add('alpha', 'a2')
    expect(texts()).toEqual(['a1', 'a2', 'm1', 'z1'])
    // A reload (remove, add again) ends up in the same place.
    alpha.dispose()
    sheets.add('alpha', 'a1')
    expect(texts()).toEqual(['a2', 'a1', 'm1', 'z1'])
  })

  test('set and dispose report changes, and nothing after disposing', () => {
    const sheet = sheets.add('p', 'one')
    sheet.set('two')
    sheet.set('two')
    expect(texts()).toEqual(['two'])
    expect(changes).toBe(2)
    sheet.dispose()
    sheet.dispose()
    sheet.set('three')
    expect(texts()).toEqual([])
    expect(changes).toBe(3)
  })
})

describe('token overrides', () => {
  beforeEach(() => setActivePinia(createPinia()))

  test('merged by full name; a plugin later in the alphabet wins; non-text is dropped', () => {
    const styles = usePluginStyles()
    const b = styles.addOverride('b', { accent: 'blue' })
    styles.addOverride('a', { '--tk-accent': 'red', text: 'white', gap: 4 as unknown as string })
    expect(styles.tokens()).toEqual({ '--tk-accent': 'blue', '--tk-text': 'white' })
    const before = styles.version
    b.set({ accent: 'blue' })
    expect(styles.version).toBe(before)
    b.set({ accent: 'green' })
    expect(styles.tokens()['--tk-accent']).toBe('green')
    b.dispose()
    expect(styles.tokens()['--tk-accent']).toBe('red')
  })
})

/** Every source file that can put a part name on an element. */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return sources(join(dir, e.name))
    // The list itself only talks about the names.
    return /\.(vue|ts)$/.test(e.name) && e.name !== 'parts.ts' ? [readFileSync(join(dir, e.name), 'utf8')] : []
  })
}

describe('named parts', () => {
  const code = sources(join(import.meta.dir, '..', 'src'))
  const used = new Set(
    code.flatMap((text) => [
      ...[...text.matchAll(/data-tk-part="([^"]+)"/g)].flatMap((m) => m[1].split(' ')),
      ...[...text.matchAll(/(?:dataset\.tkPart = |name\(\w+, )'([^']+)'/g)].map((m) => m[1]),
    ]),
  )

  // That each is on the right element is checked in the running app.
  test('every listed part is put on something', () => {
    expect(Object.keys(PARTS).filter((name) => !used.has(name))).toEqual([])
  })

  test('nothing carries a name that is not listed', () => {
    expect([...used].filter((name) => !(name in PARTS))).toEqual([])
  })

  // What plugin authors copy from has to name real parts and real tokens.
  test('the guide, the skill and the rgb-chat example name things that exist', () => {
    const read = (path: string) => readFileSync(join(import.meta.dir, '..', path), 'utf8')
    const docs = ['src/plugins/authoring/guide.md', 'src/plugins/authoring/skill.md', 'examples/plugins/rgb-chat/index.js']
      .map(read)
      .join('\n')
    // Part names given to api.ui in the docs and the other examples.
    const code = ['examples/plugins/pet/index.js', 'examples/plugins/bouncing-ball/index.js'].map(read).join('\n')
    const targets = [...(docs + code).matchAll(/(?:over: |part: |rects?\(|textRects\(|watch\(|findAll\()'([a-z]+(?:\.[a-zA-Z]+)*)'/g)].map((m) => m[1])
    expect(targets.length).toBeGreaterThan(5)
    expect(targets.filter((name) => !(name in PARTS))).toEqual([])
    const parts = [...docs.matchAll(/data-tk-part~="([^"]+)"/g)].map((m) => m[1])
    expect(parts.length).toBeGreaterThan(5)
    expect(parts.filter((name) => !(name in PARTS))).toEqual([])

    const tokens = read('src/styles/tokens.css')
    // Names written out in full; "--tk-term-*" stands for a family.
    const named = [...docs.matchAll(/--tk-[a-z0-9-]*[a-z0-9](?![a-z0-9-]*\*)/g)].map((m) => m[0])
    expect(named.filter((name) => !tokens.includes(`${name}:`))).toEqual([])
  })

  test('the file for the plugins folder lists them all and is marked as Tinkr’s', () => {
    const doc = partsDoc('Written by Tinkr.')
    expect(doc).toContain('Written by Tinkr')
    for (const name of Object.keys(PARTS)) expect(doc).toContain(`| \`${name}\` |`)
  })
})
