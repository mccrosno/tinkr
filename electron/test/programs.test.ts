// Ported from the tests in src-tauri/src/programs.rs (Unix shells; the Windows variants run on a Windows machine).
import { describe, expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
// @ts-expect-error plain CommonJS
import { runProgram } from '../src/programs.cjs'

const sh = (line: string, extra: Record<string, unknown> = {}) => runProgram({ program: 'sh', args: ['-c', line], cwd: tmpdir(), timeoutMs: 20000, ...extra })
describe.skipIf(process.platform === 'win32')('run_program', () => {
  test('returns output and exit code', async () => {
    const r = await sh('echo out; echo err 1>&2; exit 3')
    expect([r.code, r.stdout.trim(), r.stderr.trim(), r.truncated]).toEqual([3, 'out', 'err', false])
  })
  test('adds environment variables', async () => {
    expect((await sh('echo $TINKR_TEST', { env: { TINKR_TEST: 'set' } })).stdout.trim()).toBe('set')
  })
  test('passes input to the program', async () => {
    expect((await sh('sort', { input: 'hello\n' })).stdout.trim()).toBe('hello')
  })
  test('gives a program with no input an empty stdin', async () => {
    expect((await sh('cat')).stdout).toBe('')
  })
  test('stops a program that takes too long', async () => {
    const t = Date.now()
    await expect(sh('sleep 5', { timeoutMs: 200 })).rejects.toContain("didn't finish")
    expect(Date.now() - t).toBeLessThan(4000)
  })
  test('refuses paths and reports missing programs', async () => {
    for (const name of ['', './gh', '..', 'C:\\gh.exe', '/bin/sh', 'a b']) await expect(runProgram({ program: name, args: [], cwd: tmpdir(), timeoutMs: 1000 })).rejects.toContain("isn't a program name")
    await expect(runProgram({ program: 'tinkr-no-such-program', args: [], cwd: tmpdir(), timeoutMs: 1000 })).rejects.toContain("couldn't find")
    await expect(runProgram({ program: 'sh', args: [], cwd: tmpdir() + '/tinkr-no-such-folder', timeoutMs: 1000 })).rejects.toContain("isn't a folder")
  })
  test('cuts output past the limit and still finishes', async () => {
    const r = await sh('head -c 11000000 /dev/zero | tr "\\0" a')
    expect([r.stdout.length, r.truncated]).toEqual([10 * 1024 * 1024, true])
  })
})
