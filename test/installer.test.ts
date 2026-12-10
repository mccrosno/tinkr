// Installing, updating and removing plugins from git, with the real `git` and real
// folders in a temporary directory. Nothing here uses the network.

import { afterAll, afterEach, beforeEach, describe, expect, test, setDefaultTimeout } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Git, refProblem, urlProblem } from '../src/plugins/git'
import { PluginInstaller, type InstallFs, type UpdatePlan } from '../src/plugins/installer'
import type { ProgramRunner } from '../src/plugins/programs'
import { usePlugins } from '../src/stores/plugins'
import { useSettings } from '../src/stores/settings'
import { FakeFs } from './fakeFs'

// These run real git, which can take more than the usual 5 seconds on a busy Windows runner.
setDefaultTimeout(30_000)

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'tinkr-installer-')))
// Git here reads an empty global config and no system one, so the machine's own settings
// (signing, line endings, default branch) don't change what the tests see.
const noConfig = join(root, 'gitconfig')
writeFileSync(noConfig, '')
const gitEnv = { GIT_CONFIG_GLOBAL: noConfig, GIT_CONFIG_NOSYSTEM: '1' }
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))

const runner: ProgramRunner = async ({ program, args, cwd, env }) => {
  const child = Bun.spawn([program, ...args], { cwd: cwd ?? root, env: { ...process.env, ...gitEnv, ...env }, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { code, stdout, stderr, truncated: false }
}

const disk: InstallFs = {
  list: (dir) => readdir(dir),
  exists: async (path) => existsSync(path),
  mkdir: async (path) => void (await mkdir(path, { recursive: true })),
  rename: (from, to) => rename(from, to),
  removeFolder: (path) => rm(path, { recursive: true, force: true }),
  readText: (path) => readFile(path, 'utf8'),
}

/** A repository to install from, as an author would keep it. */
async function repository(files: Record<string, string>) {
  const dir = mkdtempSync(join(root, 'repo-'))
  const git = async (...args: string[]) => {
    const r = await runner({ program: 'git', args: ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], cwd: dir, input: null, timeoutMs: 0 })
    if (r.code !== 0) throw new Error(r.stderr)
    return r.stdout.trim()
  }
  const commit = async (message: string, changes: Record<string, string>) => {
    for (const [name, text] of Object.entries(changes)) writeFileSync(join(dir, name), text)
    await git('add', '-A')
    await git('commit', '-q', '-m', message)
    return git('rev-parse', 'HEAD')
  }
  await git('init', '-q', '-b', 'main')
  const first = await commit('first', files)
  return { dir, git, commit, first }
}

const manifest = (extra: object = {}) => JSON.stringify({ name: 'notes', ...extra })
const plugin = () => repository({ 'plugin.json': manifest(), 'index.js': 'export function activate() {}\n' })

let plugins: string
let staging: string
let reloaded: string[]
let installer: PluginInstaller

beforeEach(async () => {
  setActivePinia(createPinia())
  const config = mkdtempSync(join(root, 'config-'))
  plugins = join(config, 'plugins')
  staging = join(config, 'staging')
  await mkdir(plugins)
  await useSettings().load(new FakeFs({ '/config': null }), '/config/settings.json')
  reloaded = []
  installer = new PluginInstaller({
    git: new Git(runner),
    fs: disk,
    pluginsDir: plugins,
    stagingDir: staging,
    loader: {
      reload: async (name) => void reloaded.push(name),
      uninstall: async (_name, remove) => remove(),
    },
  })
})
afterEach(() => rmSync(plugins, { recursive: true, force: true, maxRetries: 3 }))

const installed = (file = 'index.js') => readFileSync(join(plugins, 'notes', file), 'utf8')
const leftOvers = () => (existsSync(staging) ? disk.list(staging) : Promise.resolve([]))
const changed = (plan: UpdatePlan) => {
  if (plan.upToDate) throw new Error('expected an update')
  return plan
}

describe('installing', () => {
  test('puts a theme in the themes folder, and finds it there to delete it', async () => {
    const themes = join(plugins, '..', 'themes')
    installer = new PluginInstaller({
      git: new Git(runner),
      fs: disk,
      pluginsDir: plugins,
      themesDir: themes,
      stagingDir: staging,
      loader: { reload: async () => {}, uninstall: async (_name, remove) => remove() },
    })
    const repo = await repository({ 'plugin.json': manifest({ contributes: { themes: ['Notes'] } }), 'index.js': '' })
    await installer.install(repo.dir)
    expect(existsSync(join(themes, 'notes', 'plugin.json'))).toBe(true)
    expect(existsSync(join(plugins, 'notes'))).toBe(false)
    await expect(installer.install(repo.dir)).rejects.toThrow('already')
    await installer.uninstall('notes')
    expect(existsSync(join(themes, 'notes'))).toBe(false)
  })

  test("puts the repository in the plugins folder under the plugin's name and records where it came from", async () => {
    const repo = await plugin()
    expect(await installer.install(` ${repo.dir} `)).toBe('notes')
    expect(installed()).toBe('export function activate() {}\n') // line endings as committed
    expect(useSettings().source('notes')).toEqual({ url: repo.dir, ref: 'main', refType: 'branch', commit: repo.first })
    expect(reloaded).toEqual(['notes'])
    expect(await leftOvers()).toEqual([])
  })

  test('takes a tag or a commit', async () => {
    const repo = await plugin()
    await repo.git('tag', 'v1')
    const second = await repo.commit('second', { 'index.js': '// two\n' })
    await installer.install(repo.dir, 'v1')
    expect(installed()).toContain('activate')
    expect(useSettings().source('notes')).toMatchObject({ ref: 'v1', refType: 'tag', commit: repo.first })

    await installer.uninstall('notes')
    await installer.install(repo.dir, second.slice(0, 10))
    expect(installed()).toBe('// two\n')
    expect(useSettings().source('notes')).toMatchObject({ ref: second, refType: 'commit' })
  })

  test("doesn't carry over an earlier plugin's approval or settings", async () => {
    const settings = useSettings()
    settings.setApproval('notes', true, ['run:gh'])
    settings.setPluginValue('notes', 'token', 'secret')
    await installer.install((await plugin()).dir)
    expect(settings.approval('notes')).toBeNull()
    expect(settings.approvedPermissions('notes')).toBeUndefined()
    expect(settings.pluginValue('notes', 'token', null)).toBeNull()
  })

  test.each([
    ['no plugin.json', { 'index.js': '' }, '', "no plugin.json"],
    ['a broken plugin.json', { 'plugin.json': '{' }, '', "isn't valid JSON"],
    ['a name that is a path', { 'plugin.json': '{ "name": "../outside" }' }, '', 'needs a "name"'],
    ['a name ending in a dot', { 'plugin.json': '{ "name": "notes." }' }, '', 'needs a "name"'],
    ["a built-in plugin's name", { 'plugin.json': '{ "name": "Chat" }' }, '', 'built-in'],
    ['no such version', { 'plugin.json': manifest() }, 'v9', 'no tag, branch or commit "v9"'],
  ])('refuses %s and leaves nothing behind', async (_what, files, version, error) => {
    usePlugins().upsertPlugin({ name: 'chat', manifest: { name: 'chat' }, builtIn: true, dir: null, state: 'active' })
    const repo = await repository(files)
    await expect(installer.install(repo.dir, version)).rejects.toThrow(error)
    expect(await disk.list(plugins)).toEqual([])
    expect(await leftOvers()).toEqual([])
    expect(reloaded).toEqual([])
  })

  test('never replaces a plugin that is there already', async () => {
    await mkdir(join(plugins, 'Notes'))
    writeFileSync(join(plugins, 'Notes', 'mine.js'), 'mine')
    useSettings().setApproval('Notes', true)
    await expect(installer.install((await plugin()).dir)).rejects.toThrow('already a plugin called "notes"')
    expect(await disk.list(join(plugins, 'Notes'))).toEqual(['mine.js'])
    expect(useSettings().approval('Notes')).toBe(true)
  })

  test("reports what git said when it can't clone", async () => {
    await expect(installer.install(join(root, 'no-such-repository'))).rejects.toThrow(/fatal:/)
  })
})

describe('updating', () => {
  test('shows what a newer version changes, and only then applies it', async () => {
    const repo = await plugin()
    await installer.install(repo.dir)
    expect(await installer.check('notes')).toMatchObject({ upToDate: true })

    const second = await repo.commit('Add a button', { 'plugin.json': manifest({ permissions: ['run:gh'] }), 'button.js': '1' })
    const plan = changed(await installer.check('notes'))
    expect(plan).toMatchObject({ from: repo.first, to: { commit: second, ref: 'main' }, dropped: 0, newPermissions: ['run:gh'] })
    expect(plan.commits[0]).toContain('Add a button')
    expect(plan.files).toEqual(['A button.js', 'M plugin.json'])
    expect(existsSync(join(plugins, 'notes', 'button.js'))).toBe(false) // looking changes nothing

    await installer.update(plan)
    expect(installed('button.js')).toBe('1')
    expect(useSettings().source('notes')?.commit).toBe(second)
    expect(reloaded).toEqual(['notes', 'notes'])
  })

  test('a plugin pinned to a tag stays there until another version is chosen', async () => {
    const repo = await plugin()
    await repo.git('tag', 'v1')
    await installer.install(repo.dir, 'v1')
    await repo.commit('second', { 'index.js': '// two\n' })
    await repo.git('tag', 'v2')
    expect(await installer.check('notes')).toMatchObject({ upToDate: true, to: { ref: 'v1' } })

    await installer.update(changed(await installer.check('notes', 'v2')))
    expect(installed()).toBe('// two\n')
    expect(useSettings().source('notes')).toMatchObject({ ref: 'v2', refType: 'tag' })

    const back = changed(await installer.check('notes', 'v1'))
    expect(back).toMatchObject({ dropped: 1, commits: [] })
  })

  test("doesn't overwrite changes made on this computer", async () => {
    const repo = await plugin()
    await installer.install(repo.dir)
    await repo.commit('second', { 'index.js': '// two\n' })
    const plan = changed(await installer.check('notes'))
    writeFileSync(join(plugins, 'notes', 'index.js'), '// mine\n')
    await expect(installer.check('notes')).rejects.toThrow('index.js')
    await expect(installer.update(plan)).rejects.toThrow('changed on this computer')
    expect(installed()).toBe('// mine\n')
  })

  test("a file the plugin wrote beside its own doesn't block an update", async () => {
    const repo = await plugin()
    await installer.install(repo.dir)
    writeFileSync(join(plugins, 'notes', 'cache.json'), '{}')
    await repo.commit('second', { 'index.js': '// two\n' })
    await installer.update(changed(await installer.check('notes')))
    expect(installed('cache.json')).toBe('{}')
  })

  test('refuses a version that renames the plugin', async () => {
    const repo = await plugin()
    await installer.install(repo.dir)
    await repo.commit('rename', { 'plugin.json': '{ "name": "other" }' })
    await expect(installer.check('notes')).rejects.toThrow('calls the plugin "other"')
  })

  test('one change at a time', async () => {
    const repo = await plugin()
    await installer.install(repo.dir)
    const first = installer.check('notes')
    await expect(installer.check('notes')).rejects.toThrow('still')
    await first
  })
})

describe('removing', () => {
  test('deletes the folder and everything recorded about the plugin', async () => {
    await installer.install((await plugin()).dir)
    useSettings().setApproval('notes', true)
    await installer.uninstall('notes')
    expect(existsSync(join(plugins, 'notes'))).toBe(false)
    expect(useSettings().source('notes')).toBeUndefined()
    expect(useSettings().approval('notes')).toBeNull()
  })

  test('also deletes a folder made by hand or by Claude', async () => {
    await mkdir(join(plugins, 'mine'))
    useSettings().setApproval('mine', true)
    await installer.uninstall('mine')
    expect(existsSync(join(plugins, 'mine'))).toBe(false)
    expect(useSettings().approval('mine')).toBeNull()
  })

  test('deletes nothing but a folder in the plugins folder', async () => {
    await mkdir(join(plugins, 'chat'))
    usePlugins().upsertPlugin({ name: 'chat', manifest: { name: 'chat' }, builtIn: true, dir: null, state: 'active' })
    for (const name of ['chat', 'missing', '', '.', '..', '../plugins']) {
      await expect(installer.uninstall(name)).rejects.toThrow('to delete')
    }
    expect(existsSync(join(plugins, 'chat'))).toBe(true)
  })
})

describe('what can be installed from', () => {
  test.each([
    'https://github.com/owner/plugin',
    'https://example.com/a/b.git',
    'ssh://git@example.com/owner/plugin.git',
    'git@github.com:owner/plugin.git',
    'file:///srv/plugin',
    'C:\\Users\\me\\My Plugins\\notes',
    '/home/me/notes',
  ])('%s', (url) => expect(urlProblem(url)).toBeNull())

  test.each([
    '',
    '--upload-pack=touch /tmp/x',
    'ext::sh -c "touch /tmp/x"',
    'http://example.com/plugin',
    'git://example.com/plugin',
    'https://token@github.com/owner/plugin',
    'https://me:secret@example.com/plugin',
    'ssh://me:secret@example.com/plugin',
    'notes',
  ])('not "%s"', (url) => expect(urlProblem(url)).not.toBeNull())

  test('versions are plain names', () => {
    for (const ok of ['main', 'v1.2.0', 'feature/x', 'abc1234', 'v1+build']) expect(refProblem(ok)).toBeNull()
    for (const bad of ['-x', 'a..b', 'a b', 'HEAD~1', 'main^']) expect(refProblem(bad)).not.toBeNull()
  })
})
