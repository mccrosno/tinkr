// The Git panel's commands against real throwaway repositories.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { branchProblem, conflictBlocks, shortWhen } from '../src/git/parse'
import { Repo } from '../src/git/repo'
import type { ProgramRunner } from '../src/plugins/programs'

const run: ProgramRunner = async ({ program, args, cwd, input, env }) => {
  const p = Bun.spawn([program, ...args], { cwd: cwd ?? undefined, stdin: input === null ? 'ignore' : new TextEncoder().encode(input), stdout: 'pipe', stderr: 'pipe', env: { ...process.env, ...env } })
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return { code, stdout, stderr, truncated: false }
}

const made: string[] = []
afterAll(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

async function scratch() {
  const dir = mkdtempSync(join(tmpdir(), 'tinkr-git-'))
  made.push(dir)
  const git = (...args: string[]) => run({ program: 'git', args, cwd: dir, input: null, timeoutMs: 30000 })
  await git('init', '--quiet', '--initial-branch=main')
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.invalid'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) await git('config', key!, value!)
  const write = (name: string, text: string) => writeFileSync(join(dir, name), text)
  const read = (name: string) => readFileSync(join(dir, name), 'utf8')
  const repo = (await Repo.find(run, dir))!
  const commitAll = async (message: string) => {
    await repo.stage(['a.txt'])
    await repo.commit(message)
  }
  write('a.txt', 'one\n')
  await commitAll('first')
  return { dir, git, write, read, repo, commitAll }
}

/** main and topic each change the same line. */
async function clashing() {
  const s = await scratch()
  await s.repo.create('topic', 'main')
  s.write('a.txt', 'topic\n')
  await s.commitAll('on topic')
  await s.repo.switchTo('main')
  s.write('a.txt', 'main\n')
  await s.commitAll('on main')
  await s.repo.switchTo('topic')
  return s
}

describe('the Git panel', () => {
  test('status separates staged, unstaged and new files, with spaces in names', async () => {
    const { repo, write } = await scratch()
    write('a.txt', 'two\n')
    write('new file.txt', 'x\n')
    await repo.stage(['a.txt'])
    write('a.txt', 'three\n')
    const s = await repo.status()
    expect(s.branch).toBe('main')
    expect(s.staged).toEqual([{ path: 'a.txt', kind: 'M', from: undefined }])
    expect(s.unstaged).toEqual([{ path: 'a.txt', kind: 'M' }, { path: 'new file.txt', kind: 'U' }])
  }, 30000)

  test('discard restores a changed file and deletes a new one; a path is never a pattern', async () => {
    const { repo, write, read, dir } = await scratch()
    write('a.txt', 'two\n')
    write('[x].txt', 'new\n')
    write('x.txt', 'keep me\n')
    for (const change of (await repo.status()).unstaged.filter((c) => c.path !== 'x.txt')) await repo.discard(change)
    expect(read('a.txt')).toBe('one\n')
    expect(existsSync(join(dir, '[x].txt'))).toBe(false)
    expect(read('x.txt')).toBe('keep me\n')
  }, 30000)

  test('commit messages are taken literally; amend and undo', async () => {
    const { repo, write } = await scratch()
    write('a.txt', 'two\n')
    await repo.stage(['a.txt'])
    await repo.commit('--amend "quoted"')
    expect((await repo.log())[0]!.subject).toBe('--amend "quoted"')
    await repo.commit('', true)
    expect((await repo.log()).length).toBe(2)
    await repo.undoLastCommit()
    expect((await repo.status()).staged.length).toBe(1)
  }, 30000)

  test('a switch that would overwrite changes is refused and changes nothing', async () => {
    const { repo, write, read } = await clashing()
    write('a.txt', 'unsaved\n')
    await expect(repo.switchTo('main')).rejects.toThrow('a.txt')
    expect(read('a.txt')).toBe('unsaved\n')
    expect((await repo.status()).branch).toBe('topic')
    expect(() => repo.switchTo('--discard-changes')).toThrow()
  }, 30000)

  test('a merge that conflicts can be aborted, or resolved and completed', async () => {
    const { repo, write, read } = await clashing()
    await expect(repo.merge('main')).rejects.toThrow()
    expect(await repo.operation()).toBe('merge')
    expect((await repo.status()).conflicts).toEqual([{ path: 'a.txt', code: 'UU' }])
    const [block] = conflictBlocks(read('a.txt'))
    expect([block!.first, block!.second]).toEqual(['topic\n', 'main\n'])
    await repo.abort('merge')
    expect(await repo.operation()).toBeNull()
    expect(read('a.txt')).toBe('topic\n')
    await expect(repo.merge('main')).rejects.toThrow()
    write('a.txt', 'both\n')
    await repo.stage(['a.txt'])
    await repo.proceed('merge')
    expect(await repo.operation()).toBeNull()
  }, 30000)

  test('a rebase that conflicts is noticed, continues, and keeps uncommitted work', async () => {
    const { repo, write, read } = await clashing()
    write('spare.txt', 'x\n')
    await repo.stage(['spare.txt'])
    await expect(repo.rebase('main')).rejects.toThrow()
    expect(await repo.operation()).toBe('rebase')
    write('a.txt', 'both\n')
    await repo.stage(['a.txt'])
    await repo.proceed('rebase')
    expect(await repo.operation()).toBeNull()
    expect(read('spare.txt')).toBe('x\n')
    expect((await repo.log()).map((c) => c.subject)).toEqual(['on topic', 'on main', 'first'])
  }, 30000)

  test('a hard reset can be undone', async () => {
    const { repo, write, read, commitAll } = await scratch()
    write('a.txt', 'two\n')
    await commitAll('second')
    const [second, first] = await repo.log()
    await repo.reset(first!.id, 'hard')
    expect(read('a.txt')).toBe('one\n')
    await repo.undoReset(second!.id, 'hard')
    expect(read('a.txt')).toBe('two\n')
  }, 30000)

  test('stash, then drop the one meant even after the numbers move', async () => {
    const { repo, write, read } = await scratch()
    write('a.txt', 'older\n')
    await repo.stashPush('older')
    const [older] = await repo.stashes()
    write('a.txt', 'newer\n')
    await repo.stashPush('newer')
    await repo.stashDrop(older!)
    const left = await repo.stashes()
    expect(left.map((s) => s.subject.endsWith('newer'))).toEqual([true])
    await repo.stashPop(left[0]!)
    expect(read('a.txt')).toBe('newer\n')
  }, 30000)

  test('branch names and conflict markers', () => {
    expect(branchProblem('feature/new-thing')).toBeNull()
    for (const bad of ['', '-x', 'a b', 'a..b', 'x.lock', 'HEAD']) expect(branchProblem(bad)).not.toBeNull()
    const text = 'a\n<<<<<<< HEAD\nmine\n||||||| base\nold\n=======\ntheirs\n>>>>>>> main\nz\n'
    const [b] = conflictBlocks(text)
    expect(text.slice(0, b!.from) + b!.first + b!.second + text.slice(b!.to)).toBe('a\nmine\ntheirs\nz\n')
    expect(conflictBlocks('=======\n>>>>>>> not a conflict\n')).toEqual([])
  })
})

test('shortens git relative times', () => {
  expect(['3 hours ago', '5 months ago', '2 minutes ago', '1 year, 2 months ago', ''].map(shortWhen)).toEqual(['3h', '5mo', '2m', '1y', ''])
})
