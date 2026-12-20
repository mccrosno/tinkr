import { useWorkspace } from '../src/stores/workspace'
import { useEditor } from '../src/stores/editor'
import { FakeFs, FakeHost } from './fakeFs'
// Chats in git worktrees: naming, the git commands on real throwaway repositories, the
// checks before removing one, and that only the card can ask for one.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { cleanRecords, isInside, recordFor, recordsFrom, worktreeRecords } from '../src/app/worktreeRecords'
import { chatMenu } from '../src/chat/rowMenu'
import { newStartForm } from '../src/chat/startForm'
import {
  addWorktree,
  commitsOnlyOn,
  currentBase,
  freeNames,
  listWorktrees,
  parseWorktreeList,
  slugFrom,
  worktreeNames,
  worktreeState,
} from '../src/git/worktree'
import type { ProgramRunner } from '../src/plugins/programs'
import { describeRemoval, someOf, useWorktrees, type RemovalPlan } from '../src/stores/worktrees'
import { useChat } from '../src/stores/chat'
import { useTerminal } from '../src/stores/terminal'

const run: ProgramRunner = async ({ program, args, cwd, input, env }) => {
  const p = Bun.spawn([program, ...args], { cwd: cwd ?? undefined, stdin: input === null ? 'ignore' : new TextEncoder().encode(input), stdout: 'pipe', stderr: 'pipe', env: { ...process.env, ...env } })
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return { code, stdout, stderr, truncated: false }
}

const made: string[] = []
afterAll(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

/** A folder holding a repository "proj" with one commit and a .gitignore for .env and node_modules. */
async function scratch() {
  const home = mkdtempSync(join(tmpdir(), 'tinkr-wt-'))
  made.push(home)
  const dir = join(home, 'proj')
  mkdirSync(dir)
  const git = async (cwd: string, ...args: string[]) => {
    const r = await run({ program: 'git', args, cwd, input: null, timeoutMs: 30000 })
    if (r.code !== 0) throw new Error(r.stderr)
    return r.stdout
  }
  await git(dir, 'init', '--quiet', '--initial-branch=main')
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.invalid'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) await git(dir, 'config', key!, value!)
  writeFileSync(join(dir, 'a.txt'), 'one\n')
  writeFileSync(join(dir, '.gitignore'), '.env\nnode_modules/\n')
  await git(dir, 'add', '-A')
  await git(dir, 'commit', '--quiet', '-m', 'first')
  return { home, dir, git }
}

describe('naming', () => {
  test('a slug is short, lowercase ASCII words from the message', () => {
    expect(slugFrom('Fix the login page, it crashes on Safari!')).toBe('fix-the-login-page-it-crashes-on')
    expect(slugFrom('Café déjà vu')).toBe('cafe-deja-vu')
    expect(slugFrom('   ')).toBe('chat')
    expect(slugFrom('日本語だけ')).toBe('chat')
    expect(slugFrom('a'.repeat(50))).toBe('a'.repeat(32))
    expect(slugFrom('con')).toBe('con-chat') // a device name on Windows
    expect(slugFrom('../../etc/passwd; rm -rf /')).toBe('etc-passwd-rm-rf')
  })

  test('names are numbered until free', async () => {
    expect(worktreeNames('proj', 'fix', 1)).toEqual({ folderName: 'proj-fix', branch: 'tinkr/fix' })
    expect(worktreeNames('proj', 'fix', 3)).toEqual({ folderName: 'proj-fix-3', branch: 'tinkr/fix-3' })
    const taken = new Set(['proj-fix', 'tinkr/fix-2'])
    expect(await freeNames('proj', 'fix', async (n) => taken.has(n.folderName) || taken.has(n.branch))).toEqual({ folderName: 'proj-fix-3', branch: 'tinkr/fix-3' })
  })

  test('git worktree list is read block by block', () => {
    const text = 'worktree C:/x/proj\nHEAD aaa\nbranch refs/heads/main\n\nworktree C:/x/proj-fix\nHEAD bbb\nbranch refs/heads/tinkr/fix\nlocked\n\nworktree C:/x/gone\nHEAD ccc\ndetached\nprunable gitdir file points to non-existent location\n'
    expect(parseWorktreeList(text)).toEqual([
      { path: 'C:/x/proj', head: 'aaa', branch: 'main', bare: false, locked: false, prunable: false },
      { path: 'C:/x/proj-fix', head: 'bbb', branch: 'tinkr/fix', bare: false, locked: true, prunable: false },
      { path: 'C:/x/gone', head: 'ccc', branch: null, bare: false, locked: false, prunable: true },
    ])
  })
})

describe('git', () => {
  test('a worktree starts from the current branch, on a new branch that follows nothing', async () => {
    const { home, dir, git } = await scratch()
    await git(dir, 'switch', '--quiet', '-c', 'feature')
    expect(await currentBase(run, dir)).toEqual({ ref: 'feature', label: 'feature' })
    const folder = join(home, 'proj-x')
    await addWorktree(run, dir, folder, 'tinkr/x', 'feature')
    expect(existsSync(join(folder, 'a.txt'))).toBe(true)
    expect((await git(folder, 'branch', '--show-current')).trim()).toBe('tinkr/x')
    expect((await git(dir, 'config', '--get-regexp', 'branch\\..*\\.merge').catch(() => '')).includes('tinkr/x')).toBe(false)
    const list = await listWorktrees(run, folder)
    expect(list).toHaveLength(2)
    expect(list[1]!.branch).toBe('tinkr/x')
  })

  test('no starting point before the first commit; a detached head starts from its commit', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'tinkr-wt-empty-'))
    made.push(empty)
    await run({ program: 'git', args: ['init', '--quiet'], cwd: empty, input: null, timeoutMs: 30000 })
    expect(await currentBase(run, empty)).toBeNull()
    const { dir, git } = await scratch()
    await git(dir, 'switch', '--quiet', '--detach')
    const base = await currentBase(run, dir)
    expect(base!.ref).toMatch(/^[0-9a-f]{40}$/)
    expect(base!.label).toHaveLength(8)
  })

  test('refuses a bad branch name or starting point', async () => {
    const { home, dir } = await scratch()
    await expect(addWorktree(run, dir, join(home, 'w'), 'bad..name', 'main')).rejects.toThrow()
    await expect(addWorktree(run, dir, join(home, 'w'), 'tinkr/ok', '--force')).rejects.toThrow()
  })

  test('state lists changes, untracked and ignored files separately', async () => {
    const { home, dir } = await scratch()
    const folder = join(home, 'proj-s')
    await addWorktree(run, dir, folder, 'tinkr/s', 'main')
    expect(await worktreeState(run, folder)).toEqual({ changes: [], ignored: [], operation: null })
    writeFileSync(join(folder, '.env'), 'SECRET=1\n')
    mkdirSync(join(folder, 'node_modules'))
    writeFileSync(join(folder, 'node_modules', 'x.js'), '')
    expect((await worktreeState(run, folder)).ignored.sort()).toEqual(['.env', 'node_modules/'])
    writeFileSync(join(folder, 'new.txt'), 'x\n')
    writeFileSync(join(folder, 'a.txt'), 'two\n')
    expect((await worktreeState(run, folder)).changes.sort()).toEqual(['a.txt', 'new.txt'])
  })

  test('commits only on a branch are counted; ones also elsewhere are not', async () => {
    const { home, dir, git } = await scratch()
    const folder = join(home, 'proj-c')
    await addWorktree(run, dir, folder, 'tinkr/c', 'main')
    expect(await commitsOnlyOn(run, dir, 'tinkr/c')).toBe(0)
    writeFileSync(join(folder, 'b.txt'), 'b\n')
    await git(folder, 'add', 'b.txt')
    await git(folder, 'commit', '--quiet', '-m', 'b')
    expect(await commitsOnlyOn(run, dir, 'tinkr/c')).toBe(1)
    await git(dir, 'branch', 'keep', 'tinkr/c')
    expect(await commitsOnlyOn(run, dir, 'tinkr/c')).toBe(0)
  })
})

describe('records', () => {
  beforeEach(() => setActivePinia(createPinia()))

  test('only usable entries are kept', () => {
    expect(cleanRecords([{ path: '/a', source: '/p', branch: 'tinkr/a', base: 'main', created: 1 }, { path: '/b' }, 'x', null])).toEqual([
      { path: '/a', source: '/p', branch: 'tinkr/a', base: 'main', created: 1 },
    ])
    expect(cleanRecords({})).toEqual([])
  })

  test('found by folder, however it is spelled, and by source', () => {
    worktreeRecords.add({ path: 'C:\\x\\proj-a', source: 'C:\\x\\proj', branch: 'tinkr/a', base: 'main', created: 1 })
    expect(recordFor('c:/x/proj-a')?.branch).toBe('tinkr/a')
    expect(recordFor(null)).toBeUndefined()
    expect(recordsFrom('C:/X/proj')).toHaveLength(1)
    worktreeRecords.remove('C:/x/proj-a')
    expect(worktreeRecords.all()).toEqual([])
  })

  test('inside a folder', () => {
    expect(isInside('/p/w/src', '/p/w')).toBe(true)
    expect(isInside('/p/w', '/p/w')).toBe(true)
    expect(isInside('/p/w-2', '/p/w')).toBe(false)
  })
})

describe('the menu and the question', () => {
  const noop = () => {}
  test('"Remove worktree" only for a worktree chat', () => {
    const run = { pin: noop, rename: noop, remove: noop, removeWorktree: noop }
    expect(chatMenu({ pinned: false, running: false }, run).map((i) => i.action)).toEqual(['pin', 'rename', 'delete'])
    expect(chatMenu({ pinned: false, running: false, worktree: true }, run).map((i) => i.action)).toEqual(['pin', 'rename', 'removeWorktree', 'delete'])
  })

  const record = { path: '/x/proj-a', source: '/x/proj', branch: 'tinkr/a', base: 'main', created: 1 }
  const plan = (over: Partial<RemovalPlan>): RemovalPlan => ({ record, gone: false, ignored: [], branchOnly: 0, main: '/x/proj', ...over })
  test('names the ignored files that would be lost, and what happens to the branch', () => {
    const asked = describeRemoval(plan({ ignored: ['.env', 'node_modules/'], branchOnly: 2 }))
    expect(asked.title).toBe('Remove “proj-a”?')
    expect(asked.text).toContain('deleted for good')
    expect(asked.items).toEqual(['.env', 'node_modules/'])
    expect(asked.text).toContain('Branch tinkr/a is kept (2 commits')
    expect(describeRemoval(plan({})).text).toContain('is deleted too')
    expect(describeRemoval(plan({})).text).toContain('Nothing uncommitted or ignored')
    expect(describeRemoval(plan({ gone: true, branchOnly: null })).text).toContain('already gone')
    expect(someOf(['a', 'b', 'c', 'd'], 2)).toBe('a, b and 2 more')
  })
})

describe('making and removing from the store', () => {
  let wt: ReturnType<typeof useWorktrees>
  let setups: string[][]
  beforeEach(() => {
    setActivePinia(createPinia())
    wt = useWorktrees()
    setups = []
    wt.configure({ run, folderExists: async (p) => existsSync(p), setup: async (...a) => void setups.push(a), forgetCommands: async () => {} })
  })

  test('a worktree is made beside the project, named from the message, numbered when taken, and recorded', async () => {
    const { home, dir } = await scratch()
    mkdirSync(join(home, 'proj-fix-login')) // taken by something else
    const madeOne = await wt.makeWorktree(dir, 'Fix login')
    expect(madeOne).toEqual({ folder: join(home, 'proj-fix-login-2'), branch: 'tinkr/fix-login-2', base: 'main' })
    expect(existsSync(join(home, 'proj-fix-login-2', 'a.txt'))).toBe(true)
    expect(recordFor(madeOne.folder)?.source).toBe(dir)
    const other = await wt.makeForChat(dir, 'Fix login')
    expect(other.branch).toBe('tinkr/fix-login-3')
    expect(setups).toEqual([[dir, other.folder, 'Setup: proj-fix-login-3']])
  })

  test('only in the top folder of a repository with a commit', async () => {
    const { dir } = await scratch()
    mkdirSync(join(dir, 'sub'))
    expect(await wt.offerFor(join(dir, 'sub'))).toBeNull()
    await expect(wt.makeWorktree(join(dir, 'sub'), 'x')).rejects.toThrow("isn't the top folder")
    expect((await wt.offerFor(dir))?.base.label).toBe('main')
  })

  // macOS's temp folder is a symlink, and Windows can hand out short names: git answers with
  // the resolved path, which isn't the text the folder was opened by.
  test('works in a project reached through a link', async () => {
    const { home } = await scratch()
    const outside = mkdtempSync(join(tmpdir(), 'tinkr-wt-link-'))
    made.push(outside)
    const link = join(outside, 'home')
    symlinkSync(home, link, 'junction') // a junction needs no admin rights on Windows; ignored elsewhere
    const { folder } = await wt.makeWorktree(join(link, 'proj'), 'linked')
    expect(await wt.remove(await wt.planRemoval(folder))).toContain('Removed the worktree')
    expect(existsSync(folder)).toBe(false)
    rmSync(link, { recursive: true, force: true }) // removes the link, not what it points to
  })

  test('removal is refused for worktrees Tinkr did not make, with changes, untracked files, a running chat or terminal', async () => {
    const { home, dir, git } = await scratch()
    const foreign = join(home, 'proj-foreign')
    await git(dir, 'worktree', 'add', '--quiet', '-b', 'mine', foreign)
    await expect(wt.planRemoval(foreign)).rejects.toThrow("Tinkr didn't make")

    const { folder } = await wt.makeWorktree(dir, 'work')
    writeFileSync(join(folder, 'new.txt'), 'x\n')
    await expect(wt.planRemoval(folder)).rejects.toThrow('1 uncommitted or untracked file')
    rmSync(join(folder, 'new.txt'))
    writeFileSync(join(folder, 'a.txt'), 'changed\n')
    await expect(wt.planRemoval(folder)).rejects.toThrow('uncommitted')
    await git(folder, 'checkout', '--', 'a.txt')

    const terminal = useTerminal()
    terminal.create(join(folder, 'src'))
    await expect(wt.planRemoval(folder)).rejects.toThrow('A terminal is open in it')
    terminal.closeAll()

    const chat = useChat()
    const busy = chat.busyIn
    ;(chat as unknown as { busyIn: (f: string) => boolean }).busyIn = () => true
    await expect(wt.planRemoval(folder)).rejects.toThrow('A chat is still working in it')
    ;(chat as unknown as { busyIn: typeof busy }).busyIn = busy

    expect(existsSync(folder)).toBe(true)
  })

  test('removing deletes the folder with its ignored files (named first), and a branch with nothing of its own', async () => {
    const { dir, git } = await scratch()
    const { folder, branch } = await wt.makeWorktree(dir, 'tidy')
    writeFileSync(join(folder, '.env'), 'SECRET=1\n')
    const plan = await wt.planRemoval(folder)
    expect(plan.ignored).toEqual(['.env'])
    expect(plan.branchOnly).toBe(0)
    expect(await wt.remove(plan)).toBe(`Removed the worktree ${folder.split(/[\\/]/).pop()}. Branch ${branch} was deleted.`)
    expect(existsSync(folder)).toBe(false)
    expect(recordFor(folder)).toBeUndefined()
    expect((await git(dir, 'branch', '--list', branch)).trim()).toBe('')
  })

  test('a branch with commits of its own is kept', async () => {
    const { dir, git } = await scratch()
    const { folder, branch } = await wt.makeWorktree(dir, 'feature')
    writeFileSync(join(folder, 'b.txt'), 'b\n')
    await git(folder, 'add', 'b.txt')
    await git(folder, 'commit', '--quiet', '-m', 'b')
    const plan = await wt.planRemoval(folder)
    expect(plan.branchOnly).toBe(1)
    expect(await wt.remove(plan)).toContain(`Branch ${branch} was kept.`)
    expect((await git(dir, 'branch', '--list', branch)).trim()).toContain(branch)
  })

  test('nothing is removed if new ignored files appeared after asking', async () => {
    const { dir } = await scratch()
    const { folder } = await wt.makeWorktree(dir, 'late')
    const plan = await wt.planRemoval(folder)
    writeFileSync(join(folder, '.env'), 'SECRET=1\n')
    await expect(wt.remove(plan)).rejects.toThrow('New ignored files appeared')
    expect(existsSync(join(folder, '.env'))).toBe(true)
  })

  test('a worktree whose folder is gone is only forgotten', async () => {
    const { dir } = await scratch()
    const { folder } = await wt.makeWorktree(dir, 'gone')
    rmSync(folder, { recursive: true, force: true })
    const plan = await wt.planRemoval(folder)
    expect(plan.gone).toBe(true)
    expect(await wt.remove(plan)).toContain('already gone')
    expect(recordFor(folder)).toBeUndefined()
  })
})

describe('switching folders', () => {
  beforeEach(() => setActivePinia(createPinia()))
  test('editor tabs and terminals stay when the folder changes', async () => {
    const { openFolder, closeFolder } = await import('../src/app/workspace')
    const fs = new FakeFs({ '/x/one/a.ts': 'a', '/x/two/b.ts': 'b' })
    useWorkspace().configure({ fs, host: new FakeHost(fs) })
    await openFolder('/x/one')
    const editor = useEditor()
    await editor.open('/x/one/a.ts')
    editor.updateText('/x/one/a.ts', 'unsaved')
    const terminal = useTerminal()
    const key = terminal.create('/x/one')

    await openFolder('/x/two')
    expect(editor.tabs.map((t) => t.text)).toEqual(['unsaved'])
    await closeFolder()
    expect(editor.tabs.map((t) => t.path)).toEqual(['/x/one/a.ts'])
    expect(terminal.tabs.map((t) => t.key)).toEqual([key])
  })
})

test('the card starts with no worktree: only the user can tick it', () => {
  expect(newStartForm({ nest: true, report: false, chats: [{}] }).worktree).toBe(false)
})
