import { describe, expect, test } from 'bun:test'
import { terminalCommand } from '../src/debug/terminalLaunch'
import { cleanSaved } from '../src/stores/debug'
import { adapterOf, connectorOf } from '../src/plugins/debugApi'
import type { DebugAdapterDefinition } from '../src/plugins/api'

const job = () => ({ write: async () => {}, onOutput: () => ({ dispose() {} }), onExit: () => ({ dispose() {} }), cancel: () => {}, closeStdin: async () => {} }) as never
const good: DebugAdapterDefinition = { id: 'rb', name: 'Ruby', extensions: ['.RB'], start: () => job(), launch: ({ path }) => ({ script: path }) }
const log = () => {}

describe('a plugin\'s debug adapter', () => {
  test('is namespaced by plugin and its endings are cleaned', () => {
    const a = adapterOf('ruby-debug', good, log)
    expect(a.id).toBe('ruby-debug:rb')
    expect(a.extensions).toEqual(['rb'])
    expect(a.request).toBe('launch')
  })

  test.each([
    [{ ...good, id: ' ' }, 'id'],
    [{ ...good, name: '' }, 'name'],
    [{ ...good, extensions: [] }, 'extensions'],
    [{ ...good, extensions: ['a/b'] }, 'extensions'],
    [{ ...good, start: undefined }, 'start'],
    [{ ...good, launch: undefined }, 'launch'],
    [{ ...good, request: 'run' }, 'request'],
  ])('refuses a definition that cannot work (%#)', (def, word) => {
    expect(() => adapterOf('p', def as never, log)).toThrow(word)
  })

  test('what a plugin throws becomes a sentence naming the adapter', async () => {
    const a = adapterOf('p', { ...good, start: () => { throw new Error('no rdbg') }, launch: () => { throw new Error('bad') }, problem: () => { throw new Error('boom') } }, log)
    await expect(a.start({ root: null })).rejects.toThrow("Ruby didn't start: no rdbg")
    await expect(a.launch({ path: 'C:/x/a.rb', root: null })).rejects.toThrow("Ruby couldn't set up a.rb: bad")
    expect(await a.problem!()).toContain("Couldn't check whether Ruby is ready")
  })

  test('problem and launch answers are checked', async () => {
    const a = adapterOf('p', { ...good, problem: () => '  ', launch: () => [] as never }, log)
    expect(await a.problem!()).toBeNull()
    expect(await a.launch({ path: 'a.rb', root: null })).toBeNull()
  })

  test('a single program takes one connection; { connect, stop } takes many', async () => {
    const one = connectorOf('Ruby', job())
    expect(one.multiple).toBe(false)
    await one.connect()
    await expect(one.connect()).rejects.toThrow('only one connection')
    const many = connectorOf('JS', { connect: () => job(), stop: () => {} })
    expect(many.multiple).toBe(true)
    await many.connect()
    await many.connect()
    expect(() => connectorOf('Bad', {})).toThrow('start() must return')
  })
})

describe('runInTerminal lines', () => {
  test('quotes every word and sets variables the way the shell does', () => {
    expect(terminalCommand('posix', { args: ['python', 'a b.py'], env: { X: '1' } })).toBe("export X='1'; 'python' 'a b.py'")
    expect(terminalCommand('powershell', { args: ['python', 'a.py'], env: {} })).toStartWith('& ')
    expect(terminalCommand('cmd', { args: ['py'], env: { A: 'x&y' } })).toBe('set "A=x&y" && "py"')
  })

  test('refuses what the shell could not take safely', () => {
    expect(terminalCommand('posix', { args: [], env: {} })).toBeInstanceOf(Error)
    expect(terminalCommand('posix', { args: ['ok'], env: { 'A;rm': '1' } })).toBeInstanceOf(Error)
    expect(terminalCommand('cmd', { args: ['a"b'], env: {} })).toBeInstanceOf(Error)
  })

  test('a null variable is removed for the run', () => {
    expect(terminalCommand('posix', { args: ['x'], env: { A: null } as never })).toBe("unset A; 'x'")
  })
})

describe('saved breakpoints', () => {
  test('keeps good ones and drops the rest', () => {
    const saved = cleanSaved({
      breakpoints: [{ path: 'a.py', line: 3, condition: 'x > 1' }, { path: 'b.py', line: 0 }, { line: 2 }, 'x', { path: 'c.py', line: 2, enabled: false, logMessage: 'hi {x}' }],
      functions: [{ name: 'main' }, { name: ' ' }],
      filters: ['raised', 3],
      watches: ['a', '', 'b', 4],
    })
    expect(saved.breakpoints.map((b) => [b.path, b.line, b.enabled, b.condition, b.logMessage])).toEqual([['a.py', 3, true, 'x > 1', undefined], ['c.py', 2, false, undefined, 'hi {x}']])
    expect(saved.breakpoints.every((b) => b.id)).toBe(true)
    expect(saved.functions.map((f) => f.name)).toEqual(['main'])
    expect(saved.filters).toEqual(['raised'])
    expect(saved.watches).toEqual(['a', 'b'])
    expect(cleanSaved(undefined)).toEqual({ breakpoints: [], functions: [], filters: null, watches: [] })
  })
})
