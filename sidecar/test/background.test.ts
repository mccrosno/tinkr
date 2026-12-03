import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { matchesPattern } from '../../shared/background'
import { backgroundFile, backgroundOptions, refusal } from '../src/background'

let root: string
let plugins: string
let folder: string

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'tinkr-background-'))
  plugins = join(root, 'plugins')
  folder = join(plugins, 'map')
  await mkdir(join(folder, '.tinkr'), { recursive: true })
  await writeFile(join(folder, 'index.js'), 'export {}')
  await writeFile(join(root, 'secret.txt'), 'no')
  await mkdir(join(root, 'elsewhere'))
  // A "junction" needs no special rights on Windows.
  await symlink(join(root, 'elsewhere'), join(folder, 'out'), 'junction')
})
afterAll(() => rm(root, { recursive: true, force: true }))

describe('patterns', () => {
  test('match within the folder only', () => {
    expect(matchesPattern('a/b/c.js', ['<plugin>/**'])).toBe(true)
    expect(matchesPattern('.tinkr/clawd/x.json', ['<plugin>/.tinkr/clawd/*.json'])).toBe(true)
    expect(matchesPattern('.tinkr/clawd/sub/x.json', ['<plugin>/.tinkr/clawd/*.json'])).toBe(false)
    expect(matchesPattern('.tinkr/clawd/x.js', ['<plugin>/.tinkr/clawd/*.json'])).toBe(false)
    for (const bad of ['../x', 'a/../x', '/x', 'C:/x', 'a\\x', 'a/.. /x', 'x.json:stream', '']) {
      expect(matchesPattern(bad, ['<plugin>/**'])).toBe(false)
    }
  })
})

const file = (path: string, patterns: string[], content?: string, plugin = 'map') =>
  backgroundFile({ pluginsDir: plugins, plugin, path, patterns, ...(content !== undefined ? { content } : {}) })
const saved = ['<plugin>/.tinkr/clawd/*.json']

describe('files', () => {
  test('writes under .tinkr, making folders, and reads it back', async () => {
    expect(await file('.tinkr/clawd/panel.json', saved)).toBeNull()
    await file('.tinkr/clawd/panel.json', saved, '{}')
    expect(await file('.tinkr/clawd/panel.json', saved)).toBe('{}')
    expect(await readFile(join(folder, '.tinkr', 'clawd', 'panel.json'), 'utf8')).toBe('{}')
  })

  test('refuses writing code, leaving the folder, links and missing plugins', async () => {
    await expect(file('index.js', ['<plugin>/**'], 'bad')).rejects.toThrow('only files under')
    await expect(file('../secret.txt', ['<plugin>/**'])).rejects.toThrow("doesn't declare")
    await expect(file('out/x.txt', ['<plugin>/**'])).rejects.toThrow('link')
    await expect(file('.tinkr/x.json', ['<plugin>/.tinkr/*'], '{}', 'nothing')).rejects.toThrow()
    await expect(file('.tinkr/x.json', ['<plugin>/.tinkr/*'], '{}', '..')).rejects.toThrow("isn't a plugin")
  })
})

describe('what a background session may do', () => {
  const tools = ['Read', 'Glob', 'Grep']
  const ask = (tool: string, input: unknown, reads = ['<plugin>/**']) => refusal(tool, input, folder, tools, reads)

  test('reads and searches inside the folder, and answers', async () => {
    expect(await ask('Read', { file_path: join(folder, 'index.js') })).toBeNull()
    expect(await ask('Glob', { pattern: '**/*.js' })).toBeNull()
    expect(await ask('Grep', { pattern: 'a..b', path: folder })).toBeNull()
    expect(await ask('StructuredOutput', {})).toBeNull()
  })

  test('nothing else', async () => {
    expect(await ask('Read', { file_path: join(root, 'secret.txt') })).not.toBeNull()
    expect(await ask('Read', { file_path: '../../secret.txt' })).not.toBeNull()
    expect(await ask('Read', { file_path: join(folder, 'out', 'x') })).not.toBeNull()
    expect(await ask('Read', { file_path: join(folder, 'index.js') }, ['<plugin>/*.json'])).not.toBeNull()
    expect(await ask('Grep', { pattern: 'x' }, ['<plugin>/*.json'])).not.toBeNull()
    expect(await ask('Glob', { pattern: '../**' })).not.toBeNull()
    expect(await ask('Glob', { pattern: '{..,a}/*' })).not.toBeNull()
    expect(await ask('Grep', { pattern: 'x', path: root })).not.toBeNull()
    for (const tool of ['Write', 'Edit', 'Bash', 'WebFetch', 'Agent']) expect(await ask(tool, {})).not.toBeNull()
    expect(await refusal('Grep', { pattern: 'x' }, folder, ['Read'], ['<plugin>/**'])).not.toBeNull()
  })

  test("the session has none of the user's settings and isn't saved", () => {
    const options = backgroundOptions('claude', { pluginsDir: plugins, plugin: 'map', prompt: 'p', schema: { type: 'object' }, tools: ['Read', 'Bash'], reads: ['<plugin>/**'], model: 'sonnet' }, new AbortController())
    expect(options.cwd).toBe(folder)
    expect(options.tools).toEqual(['Read'])
    expect(options.settingSources).toEqual([])
    expect(options.persistSession).toBe(false)
    expect(options.strictMcpConfig).toBe(true)
    expect(options.model).toBe('sonnet')
  })
})
