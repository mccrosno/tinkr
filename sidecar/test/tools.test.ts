import { describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { decide, describeTool, editTarget, forThisChat, isClaudeOwnFile, isInside, permissionDetail, readBaseline } from '../src/tools'

describe('isInside', () => {
  test('posix paths', () => {
    expect(isInside('/p/src/a.ts', '/p', false)).toBe(true)
    expect(isInside('/p', '/p', false)).toBe(true)
    expect(isInside('/p2/a.ts', '/p', false)).toBe(false) // a sibling with the same prefix
    expect(isInside('/p/../etc/passwd', '/p', false)).toBe(false)
  })
  test('windows paths ignore case', () => {
    if (process.platform !== 'win32') return // path.resolve only understands C:\ on Windows
    expect(isInside('C:\\Proj\\src\\a.ts', 'c:\\proj', true)).toBe(true)
    expect(isInside('D:\\proj\\a.ts', 'C:\\proj', true)).toBe(false)
  })
})

describe('decide (permission policy)', () => {
  const root = process.platform === 'win32' ? 'C:\\proj' : '/proj'
  const inside = join(root, 'src', 'a.ts')
  test('edits inside the project are asked about, if Claude Code asks (manual mode)', () => {
    expect(decide('Edit', { file_path: inside }, root)).toEqual({ kind: 'ask', projectEdit: true })
    expect(decide('Write', { file_path: inside, content: '' }, root)).toEqual({ kind: 'ask', projectEdit: true })
  })
  test('nothing is edited while planning', () => {
    const planned = decide('Edit', { file_path: inside }, root, undefined, true)
    expect(planned.kind === 'deny' && planned.message).toContain('plan mode')
    expect(decide('Bash', { command: 'ls' }, root, undefined, true)).toEqual({ kind: 'ask' })
  })
  test("Claude Code's plan files can be written, in any mode and with no project", () => {
    const plan = join(homedir(), '.claude', 'plans', 'a-plan.md')
    expect(decide('Write', { file_path: plan }, root, undefined, true)).toEqual({ kind: 'allow' })
    expect(decide('Write', { file_path: plan }, undefined)).toEqual({ kind: 'allow' })
  })
  test('edits outside the project, or with no project, are asked about as such', () => {
    expect(decide('Edit', { file_path: join(root, '..', 'other', 'a.ts') }, root)).toEqual({ kind: 'ask', outside: true })
    expect(decide('Write', { file_path: inside }, undefined)).toEqual({ kind: 'ask', outside: true })
    expect(decide('Write', { file_path: join(root, '..', 'a.ts') }, root, undefined, true).kind).toBe('deny') // planning
    expect(decide('Edit', {}, root).kind).toBe('deny') // no path at all
  })
  test('anything else asks the user', () => {
    expect(decide('Bash', { command: 'rm -rf build' }, root)).toEqual({ kind: 'ask' })
    expect(decide('WebFetch', { url: 'https://example.com' }, root)).toEqual({ kind: 'ask' })
  })
})

test("Claude Code's own files are its plans and memory notes, nothing else of its folder", () => {
  const config = join(tmpdir(), 'claude-config')
  const own = (...parts: string[]) => isClaudeOwnFile(join(config, ...parts), config)
  expect(own('plans', 'p.md')).toBe(true)
  expect(own('projects', 'C--proj', 'memory', 'MEMORY.md')).toBe(true)
  expect(own('projects', 'C--proj', 'abc.jsonl')).toBe(false)
  expect(own('settings.json')).toBe(false)
  expect(own('plans', '..', 'settings.json')).toBe(false)
})

test('permissionDetail shows what an edit would change', () => {
  expect(permissionDetail('Edit', { old_string: 'a\nb', new_string: 'c' })).toBe('- a\n- b\n+ c')
  expect(permissionDetail('MultiEdit', { edits: [{ old_string: 'a', new_string: 'b' }] })).toBe('- a\n+ b')
  expect(permissionDetail('Write', { content: 'x' })).toBe('+ x')
  expect(permissionDetail('Edit', { old_string: 'a\n', new_string: 'a\n\nb\n' })).toBe('- a\n+ a\n+ \n+ b')
  expect(permissionDetail('Write', { content: 'x'.repeat(10_000) })!.length).toBe(4000)
})

test('describeTool gives short labels', () => {
  const root = process.platform === 'win32' ? 'C:\\proj' : '/proj'
  expect(describeTool('Edit', { file_path: join(root, 'src', 'a.ts') }, root)).toBe('src/a.ts')
  expect(describeTool('Read', { file_path: join(root, 'README.md') }, root)).toBe('README.md')
  expect(describeTool('Bash', { command: 'npm test\necho done' })).toBe('npm test')
  expect(describeTool('Grep', { pattern: 'TODO' })).toBe('TODO')
  expect(describeTool('Mystery', { x: 1 })).toBe('')
})

test('editTarget reads file_path or notebook_path', () => {
  expect(editTarget('Edit', { file_path: '/a' })).toBe('/a')
  expect(editTarget('NotebookEdit', { notebook_path: '/n.ipynb' })).toBe('/n.ipynb')
  expect(editTarget('Read', { file_path: '/a' })).toBeNull()
})

test('forThisChat keeps suggested rules for the session only', () => {
  const out = forThisChat([{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'mkdir *' }], behavior: 'allow', destination: 'localSettings' }])
  expect(out).toEqual([{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'mkdir *' }], behavior: 'allow', destination: 'session' }])
  expect(forThisChat(undefined)).toEqual([])
  // Changing the mode is the picker's job, not a side effect of an answer.
  expect(forThisChat([{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }])).toEqual([])
})

test('readBaseline: text, missing (null), binary (undefined)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tinkr-baseline-'))
  writeFileSync(join(dir, 'a.txt'), 'hello\n')
  writeFileSync(join(dir, 'b.bin'), 'PNG\u0000')
  expect(await readBaseline(join(dir, 'a.txt'))).toBe('hello\n')
  expect(await readBaseline(join(dir, 'missing.txt'))).toBeNull()
  expect(await readBaseline(join(dir, 'b.bin'))).toBeUndefined()
})

test("Claude can't edit a plugin's git data", () => {
  const base = process.platform === 'win32' ? 'C:\\config\\tinkr' : '/config/tinkr'
  const plugins = join(base, 'plugins')
  const edit = (...parts: string[]) => decide('Edit', { file_path: join(plugins, ...parts) }, undefined, plugins)
  expect(edit('notes', '.git', 'config').kind).toBe('deny')
  expect(edit('notes', '.GIT', 'hooks', 'post-checkout').kind).toBe('deny')
  expect(edit('notes', '.gitignore').kind).toBe('ask')
  expect(edit('notes', 'index.js').kind).toBe('ask')
})
