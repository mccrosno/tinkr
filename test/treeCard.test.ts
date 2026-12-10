import { describe, expect, test } from 'bun:test'
import { isDataTree, MAX_TREE_DEPTH, MAX_TREE_ROWS, parseTree, stateOf, treeFromData, treeInside, treeKey, treeRows, type Tree, type TreeNode } from '../src/chat/blocks/treeCard'

const TYPED = `src
  chat
    blocks | done
    markdown.ts
  app | failed: no window
test | todo`

/** The tree as names, nested. */
const shape = (nodes: TreeNode[]): unknown[] => nodes.map((n) => (n.children.length ? [n.name, shape(n.children)] : n.name))
const table = (names: string[], rows: (string | number | null)[][], options: Record<string, string> = {}) =>
  treeFromData({ columns: names.map((name) => ({ name, type: 'text' as const })), rows, options })
const shown = (tree: Tree, chosen = new Map<string, boolean>()) => treeRows(tree, chosen).map((r) => r.node.name)

describe('tree', () => {
  test('indented lines become a hierarchy', () => {
    const tree = parseTree(TYPED)
    expect(shape(tree.roots)).toEqual([['src', [['chat', ['blocks', 'markdown.ts']], 'app']], 'test'])
    const app = tree.roots[0]!.children[1]!
    expect([app.note, app.state]).toEqual(['failed: no window', 'danger'])
  })

  test('tabs, list marks, blank lines and an indented fence read the same', () => {
    expect(shape(parseTree('  - a\n\n  \t- b\n  - c\r').roots)).toEqual([['a', ['b']], 'c'])
  })

  test('names are kept as written', () => {
    const [node] = parseTree('<img src=x> | one | two').roots
    expect([node!.name, node!.note, node!.state]).toEqual(['<img src=x>', 'one · two', null])
    expect(parseTree('-v\nfrom: here | x').roots.map((n) => n.name)).toEqual(['-v', 'from: here'])
  })

  test('only a state word colours the dot', () => {
    expect([stateOf('Done'), stateOf('in progress: half'), stateOf('blocked (waiting on Ann)'), stateOf('todo - later')]).toEqual(['done', 'active', 'warn', 'planned'])
    expect([stateOf('new york'), stateOf('3 files'), stateOf('')]).toEqual([null, null, null])
  })

  test('bad input is said plainly', () => {
    expect(() => parseTree('  \n')).toThrow('no rows')
    expect(() => parseTree('a\n    b\n  c')).toThrow('"c" is indented')
    expect(() => parseTree('  a\nb')).toThrow('"b" is indented')
    expect(() => parseTree('a\n├── b')).toThrow('spaces only')
    expect(() => parseTree('| done')).toThrow('no name')
    expect(() => parseTree(Array.from({ length: MAX_TREE_DEPTH + 1 }, (_, i) => `${' '.repeat(i)}n${i}`).join('\n'))).toThrow('levels deep')
    expect(() => parseTree(Array.from({ length: MAX_TREE_ROWS + 1 }, (_, i) => `n${i}`).join('\n'))).toThrow('at most')
  })

  test('how much starts open', () => {
    expect(shown(parseTree(TYPED))).toEqual(['src', 'chat', 'blocks', 'markdown.ts', 'app', 'test'])
    expect(shown(parseTree(`open: 1\n${TYPED}`))).toEqual(['src', 'chat', 'app', 'test'])
    expect(shown(parseTree(`open: none\n${TYPED}`))).toEqual(['src', 'test'])
    const big = parseTree(`a\n  b\n    c\n${Array.from({ length: 40 }, (_, i) => `n${i}`).join('\n')}`)
    expect(shown(big).slice(0, 3)).toEqual(['a', 'b', 'n0'])
  })

  test('what the user folded wins, and the same name twice folds apart', () => {
    const tree = parseTree('a\n  x\na\n  y')
    expect(tree.roots.map((n) => n.key)).toEqual(['/a', '/a#1'])
    expect(shown(tree, new Map([['/a', false]]))).toEqual(['a', 'a', 'y'])
  })

  test('the lines carry on only past rows with more to come', () => {
    const rows = treeRows(parseTree('a\n  b\n    c\n      d\n  e'), new Map())
    expect(rows.map((r) => [r.node.name, r.depth, r.last, r.rails])).toEqual([
      ['a', 0, true, []],
      ['b', 1, false, []],
      ['c', 2, true, [true]],
      ['d', 3, true, [true, false]],
      ['e', 1, true, []],
    ])
    expect([rows[4]!.parent, rows[4]!.position, rows[4]!.size]).toEqual([0, 2, 2])
  })

  test('arrow keys move, open and shut', () => {
    const tree = parseTree('open: 1\na\n  b\n    c\n  d')
    const rows = treeRows(tree, new Map())
    expect(treeKey(rows, 1, 'ArrowRight')).toEqual({ focus: 1, open: true })
    expect(treeKey(rows, 0, 'ArrowRight')).toEqual({ focus: 1 })
    expect(treeKey(rows, 0, 'ArrowLeft')).toEqual({ focus: 0, open: false })
    expect(treeKey(rows, 2, 'ArrowLeft')).toEqual({ focus: 0 })
    expect(treeKey(rows, 2, 'ArrowDown')).toEqual({ focus: 2 })
    expect(treeKey(rows, 2, 'Enter')).toEqual({ focus: 2 })
    expect(treeKey(rows, 0, 'End')).toEqual({ focus: 2 })
    expect(treeKey(rows, 0, 'Tab')).toBeNull()
  })

  test('a shut row says what is inside', () => {
    expect(treeInside(parseTree(TYPED).roots[0]!)).toEqual({ count: 4, words: '4 inside: 1 done, 1 failed', state: 'danger' })
  })

  test('data lines are told from typed rows', () => {
    expect(isDataTree('from: a.csv\npath: file')).toBe(true)
    expect(isDataTree('path: p\nrows:\np\na/b')).toBe(true)
    expect(isDataTree(TYPED)).toBe(false)
    expect(isDataTree('app\n  from: the server\n  rows:')).toBe(false)
  })

  test('from a path column, with the folders made', () => {
    const tree = table(['path', 'status', 'note'], [['src/a.ts', 'done', '12 lines'], ['src\\lib\\b.ts', '', 'x'], ['src', 'changed', null]])
    expect(shape(tree.roots)).toEqual([['src', ['a.ts', ['lib', ['b.ts']]]]])
    expect([tree.roots[0]!.state, tree.roots[0]!.children[0]!.note]).toEqual(['warn', 'done · 12 lines'])
  })

  test('from a parent column, in any order of rows', () => {
    const tree = table(['person', 'boss'], [['Cy', 'Bea'], ['Ann', ''], ['Bea', 'Ann']], { parent: 'boss' })
    expect(shape(tree.roots)).toEqual([['Ann', [['Bea', ['Cy']]]]])
  })

  test('ids, and a parent with no row of its own', () => {
    const byId = table(['id', 'name', 'parent'], [[1, 'Root', null], [2, 'Same', 1], [3, 'Same', 1]])
    expect(shape(byId.roots)).toEqual([['Root', ['Same', 'Same']]])
    const grouped = table(['name', 'parent'], [['saw', 'Tools'], ['axe', 'Tools']])
    expect(shape(grouped.roots)).toEqual([['Tools', ['saw', 'axe']]])
  })

  test('data that is no tree is said plainly', () => {
    expect(() => table(['a'], [['x']])).toThrow('how the rows nest')
    expect(() => table(['a'], [['x']], { path: 'b' })).toThrow('b')
    expect(() => table(['path'], [])).toThrow('no rows')
    expect(() => table(['path'], [['a'], ['a/']])).toThrow('twice')
    expect(() => table(['path'], [['/']])).toThrow('empty path')
    expect(() => table(['name', 'parent'], [['a', 'b'], ['b', 'a']])).toThrow('under itself')
    expect(() => table(['name', 'parent'], [['a', ''], ['a', ''], ['b', 'a']])).toThrow('More than one')
    expect(() => table(['path', 'parent'], [['a', '']], { path: 'path', parent: 'parent' })).toThrow('not both')
    expect(() => table(['path'], [['a']], { open: 'lots' })).toThrow('open:')
  })
})
