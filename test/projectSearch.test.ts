// The parsing is tested on its own, and the search itself with the real git in a temporary folder.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MATCH_LIMIT, matchingFiles, readMatches, searchProject } from '../src/app/projectSearch'
import { endOfLineForGit, matcher, pathArgs, type SearchOptions } from '../src/app/searchPattern'
import type { ProgramsApi } from '../src/plugins/api'

const record = (path: string, line: number, text: string) => `${path}\0${line}\0${text}\n`

describe('reading what git found', () => {
  test('grouped by file, with full paths', () => {
    const stdout = record('src/a.ts', 3, 'const Needle = 1\r') + record('src/a.ts', 9, 'needle()') + record('b:c.txt', 1, 'a needle')
    const found = readMatches('C:\\work', { stdout, truncated: false }, matcher('needle'))
    expect(found.count).toBe(3)
    expect(found.more).toBe(false)
    expect(found.files.map((f) => [f.path, f.matches.length])).toEqual([
      ['C:\\work\\src\\a.ts', 2],
      ['C:\\work\\b:c.txt', 1],
    ])
    expect(found.files[0]!.matches[0]).toMatchObject({ line: 3, index: 0, before: 'const ', found: 'Needle', after: ' = 1' })
  })

  test('on Linux the paths keep forward slashes, and a backslash in a name stays one', () => {
    const found = readMatches('/home/me/app', { stdout: record('src/a\\b.ts', 1, 'x'), truncated: false }, matcher('x'))
    expect(found.files[0]!.path).toBe('/home/me/app/src/a\\b.ts')
  })

  test('stops at the limit, and drops a record that was cut off', () => {
    const many = Array.from({ length: MATCH_LIMIT + 5 }, (_, i) => record('a', i + 1, 'x')).join('')
    expect(readMatches('/p', { stdout: many, truncated: false }, matcher('x'))).toMatchObject({ count: MATCH_LIMIT, more: true })
    expect(readMatches('/p', { stdout: record('a', 1, 'x') + 'b\0' + '2\0x', truncated: true }, matcher('x'))).toMatchObject({ count: 1, more: true })
  })

  test('each occurrence on a line is its own entry', () => {
    const found = readMatches('/p', { stdout: record('a', 2, 'x or x'), truncated: false }, matcher('x'))
    expect(found.count).toBe(2)
    expect(found.files[0]!.matches.map((m) => [m.index, m.before])).toEqual([[0, ''], [1, 'x or ']])
  })

  test('a long line is cut around the match', () => {
    const stdout = record('a', 1, `${'a'.repeat(500)}needle${'b'.repeat(500)}`)
    const shown = readMatches('/p', { stdout, truncated: false }, matcher('needle')).files[0]!.matches[0]!
    expect(shown.found).toBe('needle')
    expect(shown.before.length).toBe(17)
    expect(shown.after.length).toBe(161)
  })
})

describe('the search as git is told it', () => {
  test('"$" allows for a Windows line ending, but not "\\$" or one in brackets', () => {
    expect(endOfLineForGit('a$')).toBe('a(?=\\r?$)')
    expect(endOfLineForGit('\\$[$]')).toBe('\\$[$]')
  })

  test('include and exclude become pathspecs', () => {
    expect(pathArgs({})).toEqual(['.'])
    expect(pathArgs({ include: './src/, *.ts' })).toEqual([':(glob)**/src', ':(glob)**/src/**', ':(glob)**/*.ts', ':(glob)**/*.ts/**'])
    expect(pathArgs({ exclude: 'a/b' })).toEqual(['.', ':(exclude,glob)a/b', ':(exclude,glob)a/b/**'])
  })
})

describe('with the real git', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tinkr-search-'))
  const run: ProgramsApi['run'] = async (program, args = [], options = {}) => {
    const done = Bun.spawnSync([program, ...args], { cwd: options.cwd, env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() } })
    return { code: done.exitCode, stdout: done.stdout.toString(), stderr: done.stderr.toString(), truncated: false }
  }
  const names = async (query: string, options: SearchOptions = {}) => (await searchProject(run, dir, query, options)).files.map((f) => f.relative).sort()

  beforeAll(() => {
    for (const folder of ['src', 'node_modules', 'out']) mkdirSync(join(dir, folder))
    writeFileSync(join(dir, 'src', 'a.ts'), 'const Needle = 1\n')
    writeFileSync(join(dir, 'with space.txt'), 'a needle (a.b)\n')
    writeFileSync(join(dir, 'node_modules', 'dep.js'), 'needle\n')
    writeFileSync(join(dir, 'out', 'built.js'), 'needle\n')
    writeFileSync(join(dir, 'binary.bin'), 'needle\0needle')
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  test('a folder that is not a repository: built folders and binaries are skipped', async () => {
    expect(await names('needle')).toEqual(['out/built.js', 'src/a.ts', 'with space.txt'])
    expect(await names('Needle', { matchCase: true })).toEqual(['src/a.ts'])
    expect(await names('(a.b)')).toEqual(['with space.txt']) // plain text, not a pattern
    expect(await names('not there')).toEqual([])
    expect(await names('--help')).toEqual([])
  })

  test('whole word, regular expressions, and files to include or exclude', async () => {
    writeFileSync(join(dir, 'src', 'words.txt'), 'needles\r\nlast needle\r\n')
    expect((await searchProject(run, dir, 'needle', { wholeWord: true, include: 'words.txt' })).count).toBe(1)
    // "$" works though the lines end in CRLF.
    expect((await searchProject(run, dir, 'ne+dle$', { regex: true, include: 'src' })).files.map((f) => f.relative)).toEqual(['src/words.txt'])
    expect(await names('needle', { include: 'src, *.js', exclude: 'words.txt' })).toEqual(['out/built.js', 'src/a.ts'])
    expect(await names('needle', { exclude: 'src' })).toEqual(['out/built.js', 'with space.txt'])
    expect((await matchingFiles(run, dir, 'last', { include: 'src' })).length).toBe(1)
    await expect(names('(', { regex: true })).rejects.toThrow()
    rmSync(join(dir, 'src', 'words.txt'))
  })

  test('a repository: new files are searched, ignored ones are not', async () => {
    await run('git', ['init', '--quiet'], { cwd: dir })
    writeFileSync(join(dir, '.gitignore'), 'out/\nnode_modules/\n.env\n')
    writeFileSync(join(dir, '.env'), 'KEY=needle\n')
    expect(await names('needle')).toEqual(['src/a.ts', 'with space.txt'])
    // Asked for, ignored files are searched too.
    expect(await names('needle', { ignored: true })).toEqual(['.env', 'node_modules/dep.js', 'out/built.js', 'src/a.ts', 'with space.txt'])
    expect(await names('needle', { ignored: true, include: '.env' })).toEqual(['.env'])
  })
})
