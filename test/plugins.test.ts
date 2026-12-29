import { useChat } from '../src/stores/chat'
import type { AgentProvider } from '../src/agent/types'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import type { PluginManifest, PluginModule, TinkrApi } from '../src/plugins/api'
import { pluginFileUrl } from '../src/plugins/diskSource'
import { approvalPrompt, permissionsOf, type ApprovalRequest } from '../src/plugins/approval'
import { createApi } from '../src/plugins/host'
import type { ProgramRequest } from '../src/plugins/programs'
import { PluginLoader, type PluginSource } from '../src/plugins/loader'
import { versionProblem } from '../src/plugins/version'
import { keybindingOf, normalizeKeybinding } from '../src/app/keys'
import { usePlugins } from '../src/stores/plugins'
import { startupEnv, startupScript } from '../src/plugins/terminalStartup'
import type { PtyHandlers, PtyOptions } from '../src/terminal/pty'
import { useTerminal } from '../src/stores/terminal'
import { useSettings } from '../src/stores/settings'
import { useWorkspace } from '../src/stores/workspace'
import { FakeFs } from './fakeFs'

// The registry gives each panel a container element. Bun has no DOM; this is all it uses.
class FakeElement {
  className = ''
  dataset: Record<string, string> = {}
  textContent = ''
  removed = false
  remove() {
    this.removed = true
  }
}
const realDocument = (globalThis as { document?: unknown }).document
beforeAll(() => {
  ;(globalThis as { document?: unknown }).document = { createElement: () => new FakeElement() }
})
afterAll(() => {
  ;(globalThis as { document?: unknown }).document = realDocument
})

/** Plugins defined in code, served like a plugins folder. */
class FakeSource implements PluginSource {
  dir = '/home/me/.config/tinkr/plugins'
  modules = new Map<string, PluginModule>()
  manifests = new Map<string, PluginManifest | string>()
  /** Other files in plugin folders, by "<plugin>/<path>". */
  files = new Map<string, string>()
  imports: string[] = []
  onChange: (paths: string[]) => void = () => {}
  add(name: string, module: PluginModule, manifest: Partial<PluginManifest> = {}) {
    this.manifests.set(name, { name, ...manifest })
    this.modules.set(name, module)
  }
  async list() {
    return [...this.manifests.keys()]
  }
  async manifest(name: string) {
    const m = this.manifests.get(name)
    if (m === undefined) throw new Error('not found')
    if (typeof m === 'string') throw new Error(m)
    return m
  }
  async importModule(name: string, main: string, version: number) {
    this.imports.push(`${name}@${version}`)
    const m = this.modules.get(name)
    if (!m) throw new Error(`cannot import ${main}`)
    return m
  }
  async readFile(name: string, path: string) {
    const text = this.files.get(`${name}/${path}`)
    if (text === undefined) throw new Error(`not found: ${path}`)
    return text
  }
  fileUrl(name: string, path: string, version: number) {
    return `tinkr-plugin://localhost/${name}/${version}/${path}`
  }
  async watch(onChange: (paths: string[]) => void) {
    this.onChange = onChange
    return () => {}
  }
  /** As the watcher would report a change inside plugin `name`. */
  touch(name: string) {
    this.onChange([`${this.dir}/${name}/index.js`])
  }
}

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms))
let source: FakeSource
let asked: string[]
let answer: boolean
let loader: PluginLoader
let registry: ReturnType<typeof usePlugins>

beforeEach(async () => {
  setActivePinia(createPinia())
  registry = usePlugins()
  await useSettings().load(new FakeFs({ '/home/me/.config/tinkr': null }), '/home/me/.config/tinkr/settings.json')
  source = new FakeSource()
  asked = []
  answer = true
  loader = new PluginLoader(source, async (m) => (asked.push(m.name), answer), 5)
})

/** Start up as the app does: built-ins, disk, then the deferred questions. */
async function boot() {
  await loader.loadFromDisk()
  await loader.askPending()
}

describe('plugin loading', () => {
  test('a new plugin is asked about once; yes loads it and is remembered', async () => {
    let activated = 0
    source.add('notes', { activate: () => void activated++ })
    await boot()
    expect(asked).toEqual(['notes'])
    expect(activated).toBe(1)
    expect(registry.record('notes')?.state).toBe('active')
    expect(useSettings().approval('notes')).toBe(true)

    // Next launch: no question.
    const again = new PluginLoader(source, async (m) => (asked.push(m.name), true), 5)
    await again.loadFromDisk()
    await again.askPending()
    expect(asked).toEqual(['notes'])
  })

  test('startup does not wait for the question; the plugin waits for the answer', async () => {
    source.add('notes', { activate: () => {} })
    await loader.loadFromDisk()
    expect(asked).toEqual([])
    expect(registry.record('notes')?.state).toBe('awaiting-approval')
    await loader.askPending()
    expect(registry.record('notes')?.state).toBe('active')
  })

  test('no keeps it off, and it can be turned on later', async () => {
    answer = false
    source.add('notes', { activate: () => {} })
    await boot()
    expect(registry.record('notes')?.state).toBe('disabled')
    expect(source.imports).toEqual([]) // its code never ran
    await loader.setEnabled('notes', true)
    expect(registry.record('notes')?.state).toBe('active')
  })

  test('errors are recorded and logged, and what it registered before failing is removed', async () => {
    source.add('broken', {
      activate(api) {
        api.commands.register({ id: 'half', title: 'Half done', run() {} })
        throw new Error('boom')
      },
    })
    await boot()
    expect(registry.record('broken')).toMatchObject({ state: 'error', error: 'boom' })
    expect(registry.commands.has('broken.half')).toBe(false)
    expect(registry.log.some((l) => l.plugin === 'broken' && l.level === 'error' && l.text.includes('boom'))).toBe(true)
  })

  test('bad manifests: invalid JSON, a name that does not match the folder, no activate()', async () => {
    source.manifests.set('badjson', "plugin.json isn't valid JSON: Unexpected token")
    source.add('renamed', { activate: () => {} }, { name: 'other' })
    source.add('noactivate', {} as PluginModule)
    await boot()
    expect(registry.record('badjson')?.state).toBe('error')
    expect(registry.record('renamed')?.error).toMatch(/must match/)
    expect(registry.record('noactivate')?.error).toMatch(/activate\(api\)/)
  })

  test('a folder without plugin.json is skipped quietly (it may be half written)', async () => {
    source.manifests.set('halfway', undefined as unknown as string)
    source.manifests.delete('halfway')
    await boot()
    expect(registry.plugins).toEqual([])
  })

  test('hot reload: a change re-imports with a new version and re-activates; panels keep their place', async () => {
    let n = 0
    source.add('notes', {
      activate(api) {
        n++
        api.panels.register({ id: 'main', title: `Notes ${n}`, mount: () => {} })
      },
      deactivate() {
        n += 100
      },
    })
    await boot()
    const removed: string[] = []
    registry.onPanelRemoved((id) => removed.push(id))
    source.touch('notes')
    source.touch('notes') // a burst of writes reloads once
    await tick(60)
    expect(source.imports).toEqual(['notes@1', 'notes@2'])
    expect(registry.panels.get('notes.main')?.title).toBe('Notes 102')
    expect(removed).toEqual([]) // re-registered: the dock keeps it where it was
  })

  test('a panel the reloaded plugin no longer registers is removed', async () => {
    let first = true
    source.add('notes', {
      activate(api) {
        if (first) api.panels.register({ id: 'old', title: 'Old', mount: () => {} })
        first = false
      },
    })
    await boot()
    const removed: string[] = []
    registry.onPanelRemoved((id) => removed.push(id))
    await loader.reload('notes')
    expect(removed).toEqual(['notes.old'])
  })

  test('a deleted plugin folder unloads the plugin', async () => {
    let cleaned = false
    source.add('notes', { activate: (api) => void api.panels.register({ id: 'p', title: 'P', mount: () => () => (cleaned = true) }) })
    await boot()
    source.manifests.delete('notes')
    source.touch('notes')
    await tick(60)
    expect(cleaned).toBe(true)
    expect(registry.record('notes')).toBeUndefined()
    expect(registry.panels.size).toBe(0)
  })

  test('built-ins always run and keep bare ids', async () => {
    await loader.loadBuiltIns([{ manifest: { name: 'core' }, activate: (api) => void api.commands.register({ id: 'chat.new', title: 'New chat', run: () => 7 }) }])
    expect(await registry.executeCommand('chat.new')).toBe(7)
  })
})

describe('themes from plugins', () => {
  test('a themes-only plugin: JSON + CSS files, no code; the picture becomes a plugin URL', async () => {
    source.manifests.set('sunset', { name: 'sunset', themes: ['themes/sunset.json'] })
    source.files.set(
      'sunset/themes/sunset.json',
      JSON.stringify({ id: 'sunset', name: 'Sunset', kind: 'dark', tokens: { accent: '#f90' }, background: { image: 'img/sky.webp', opacity: 0.8 }, translucency: 0.3, blur: 10, cssFile: 'themes/extra.css' }),
    )
    source.files.set('sunset/themes/extra.css', '.chat { letter-spacing: 0.01em }')
    await boot()
    expect(registry.record('sunset')?.state).toBe('active')
    expect(source.imports).toEqual([]) // no code was imported
    const t = registry.themes.find((x) => x.id === 'sunset.sunset')!
    expect(t).toMatchObject({ name: 'Sunset', kind: 'dark', tokens: { accent: '#f90' }, translucency: 0.3, blur: 10, css: '.chat { letter-spacing: 0.01em }' })
    expect(t.background).toEqual({ url: 'tinkr-plugin://localhost/sunset/1/img/sky.webp', size: 'cover', position: 'center', opacity: 0.8 })
  })

  test('a broken theme file fails the plugin with the file named', async () => {
    source.manifests.set('bad', { name: 'bad', themes: ['t.json'] })
    source.files.set('bad/t.json', '{ not json')
    await boot()
    expect(registry.record('bad')?.state).toBe('error')
    expect(registry.record('bad')?.error).toMatch(/theme file t\.json/)
  })

  test('themes from code: kind is required, translucency is capped, URLs are kept', () => {
    const api = createApi({ name: 'p', manifest: { name: 'p' }, dir: null, builtIn: false, fileUrl: (f) => `u/${f}` }).api
    expect(() => api.themes.register({ id: 'x', name: 'X', kind: 'blue' as 'dark' })).toThrow(/"kind"/)
    api.themes.register({ id: 'y', name: 'Y', kind: 'light', translucency: 5, background: { image: 'https://example.com/a.png', size: 'tile' } })
    const t = registry.themes.find((x) => x.id === 'p.y')!
    expect(t.translucency).toBe(0.9)
    expect(t.background?.url).toBe('https://example.com/a.png')
    expect(api.plugin.url('a/b.png')).toBe('u/a/b.png')
  })
})

describe('the plugin API', () => {
  let api: TinkrApi
  beforeEach(() => {
    api = createApi({ name: 'notes', manifest: { name: 'notes' }, dir: '/p/notes', builtIn: false }).api
  })

  test('ids are prefixed with the plugin name; duplicates are refused', () => {
    api.commands.register({ id: 'go', title: 'Go', keybinding: 'Ctrl+Alt+G', run() {} })
    expect(registry.commands.get('notes.go')?.keybinding).toBe('ctrl+alt+g')
    expect(() => api.commands.register({ id: 'go', title: 'Again', run() {} })).toThrow(/already registered/)
  })

  test('disposeAll removes everything the plugin registered', () => {
    const handle = createApi({ name: 'x', manifest: { name: 'x' }, dir: null, builtIn: false })
    handle.api.commands.register({ id: 'a', title: 'A', run() {} })
    handle.api.actions.register({ id: 'b', slot: 'titlebar', title: 'B', run() {} })
    handle.api.panels.register({ id: 'c', title: 'C', mount: () => {} })
    handle.api.layout.registerPreset({ id: 'd', name: 'D', layout: {} })
    handle.disposeAll()
    expect([registry.commands.size, registry.actions.length, registry.panels.size, registry.presets.length]).toEqual([0, 0, 0, 0])
  })

  test('agent, fs and pty need their permission; using them without it explains how to ask', () => {
    expect(() => api.agent.busy()).toThrow(/needs "agent" in the "permissions" list of notes\/plugin.json/)
    expect(() => api.terminal.create()).toThrow(/"pty"/)
    expect(() => api.workspace.readText('a.txt')).toThrow(/"fs"/)
    expect(api.workspace.root()).toBeNull() // reading the folder's path is always allowed
  })

  test('file access stays inside the open folder', async () => {
    const withFs = createApi(
      { name: 'files', manifest: { name: 'files', permissions: ['fs'] }, dir: null, builtIn: false },
      new FakeFs({ '/proj/a.txt': 'hello', '/secret.txt': 'no' }),
    ).api
    useWorkspace().root = '/proj'
    expect(await withFs.workspace.readText('a.txt')).toBe('hello')
    expect(await withFs.workspace.readText('/proj/a.txt')).toBe('hello')
    await expect(withFs.workspace.readText('/secret.txt')).rejects.toThrow(/outside the open folder/)
    await expect(withFs.workspace.readText('../secret.txt')).rejects.toThrow(/".." isn't allowed/)
  })

  test('settings are per plugin and survive as JSON', async () => {
    await api.settings.set('count', 3)
    const heard: string[] = []
    api.settings.onDidChange((k) => heard.push(k))
    await api.settings.set('list', [1, 2])
    expect(api.settings.get('count', 0)).toBe(3)
    expect(api.settings.get('missing', 'x')).toBe('x')
    expect(heard).toEqual(['list'])
    expect(useSettings().data.plugin?.notes).toEqual({ count: 3, list: [1, 2] })
  })

  test('icons: path data is kept, .svg files become URLs in the plugin folder, anything else is reported', () => {
    const withUrls = createApi({ name: 'p', manifest: { name: 'p' }, dir: null, builtIn: false, fileUrl: (f) => `u/${f}` }).api
    withUrls.panels.register({ id: 'path', title: 'Path', icon: 'M4 6h16', mount: () => {} })
    withUrls.panels.register({ id: 'file', title: 'File', icon: 'img/a.svg', mount: () => {} })
    withUrls.actions.register({ id: 'bad', slot: 'titlebar', title: 'Bad', icon: 'img/a.png', run() {} })
    expect(registry.panels.get('p.path')?.icon).toEqual({ path: 'M4 6h16' })
    expect(registry.panels.get('p.file')?.icon).toEqual({ url: 'u/img/a.svg' })
    expect(registry.actions.find((a) => a.key === 'p.bad')?.icon).toBeNull()
    expect(registry.log.filter((l) => l.level === 'warn').map((l) => l.text)).toEqual([expect.stringContaining('"icon" must be')])
  })

  test("panels say whether they're enabled or want attention; a throwing function counts as the default", () => {
    let errors = false
    api.panels.register({ id: 'a', title: 'A', isEnabled: () => false, badge: () => errors, mount: () => {} })
    api.panels.register({
      id: 'b',
      title: 'B',
      isEnabled() {
        throw new Error('broken')
      },
      mount: () => {},
    })
    expect([registry.panelEnabled('notes.a'), registry.panelBadge('notes.a')]).toEqual([false, false])
    errors = true
    expect(registry.panelBadge('notes.a')).toBe(true)
    expect([registry.panelEnabled('notes.b'), registry.panelBadge('notes.b')]).toEqual([true, false])
    expect(registry.panelEnabled('nothing')).toBe(true)
  })

  test('panels: mounted once into their own element, told about visibility, cleaned up on dispose', () => {
    const seen: boolean[] = []
    let mounts = 0
    let cleaned = false
    const d = api.panels.register({
      id: 'main',
      title: 'Main',
      location: 'bottom',
      mount(el, ctx) {
        mounts++
        ;(el as unknown as FakeElement).textContent = 'hi'
        ctx.onDidChangeVisibility((v) => seen.push(v))
        ctx.setTitle('Renamed')
        return () => (cleaned = true)
      },
    })
    const entry = registry.panels.get('notes.main')!
    expect(entry).toMatchObject({ title: 'Renamed', location: 'bottom', icon: null })
    registry.setPanelVisible('notes.main', true)
    registry.setPanelVisible('notes.main', true) // no change, no call
    registry.setPanelVisible('notes.main', false)
    expect(seen).toEqual([true, false])
    expect(mounts).toBe(1)
    d.dispose()
    expect(cleaned).toBe(true)
    expect((entry.el as unknown as FakeElement).removed).toBe(true)
  })

  test('a panel whose mount throws shows the error instead of breaking the app', () => {
    api.panels.register({
      id: 'bad',
      title: 'Bad',
      mount() {
        throw new Error('nope')
      },
    })
    expect((registry.panels.get('notes.bad')!.el as unknown as FakeElement).textContent).toMatch(/failed to start: nope/)
  })
})

describe('plan usage and running slash commands', () => {
  const apiFor = (permissions: PluginManifest['permissions'], name = 'deck') =>
    createApi({ name, manifest: { name, permissions }, dir: null, builtIn: false }, new FakeFs({})).api
  const core = () => createApi({ name: 'core', manifest: { name: 'core' }, dir: null, builtIn: true }, new FakeFs({})).api

  test('reading usage needs the "usage" permission', async () => {
    expect(() => apiFor([]).usage.get()).toThrow(/needs "usage"/)
    // With it, the request gets as far as the agent (none is connected here).
    await expect(apiFor(['usage']).usage.get()).rejects.toThrow(/not connected/)
  })

  test('usage is the agent of the chat on screen, or the one asked for', async () => {
    const asked: string[] = []
    await useChat().connect({
      onEvent: () => () => {},
      connect: async () => {},
      getUsage: async () => (asked.push('claude'), { plan: 'max', limitsAvailable: true, windows: [] }),
      getAgentUsage: async (id: string) => {
        asked.push(id)
        return id === 'codex' ? { plan: 'ChatGPT Plus', limits: [{ label: '5 hours', used: 8, resetsAt: null, windowMinutes: 300 }], notes: [] } : { limits: [], notes: ['No plan limit here.'] }
      },
      listAgentModels: async () => [],
    } as unknown as AgentProvider)
    const usage = apiFor(['usage']).usage
    expect(await usage.get()).toMatchObject({ agent: 'claude', plan: 'max' })
    useChat().setAgent('codex')
    expect(await usage.get()).toMatchObject({ agent: 'codex', plan: 'ChatGPT Plus', limitsAvailable: true, windows: [{ used: 8, windowMinutes: 300 }] })
    expect(await usage.get({ agent: 'opencode' })).toMatchObject({ agent: 'opencode', limitsAvailable: false, unavailable: 'No plan limit here.', windows: [] })
    expect(await usage.get({ agent: 'claude' })).toMatchObject({ agent: 'claude' })
    await usage.get() // kept for a while
    expect(asked).toEqual(['claude', 'codex', 'opencode'])
    await expect(usage.get({ agent: 'nobody' as 'codex' })).rejects.toThrow(/no agent/)
  })

  test("a plugin runs its own commands and Tinkr's reports, and nothing else", async () => {
    core().slashCommands.register({ name: 'usage', pluginAccess: 'usage', run: (_a, { reply }) => reply('12%') })
    core().slashCommands.register({ name: 'mode', run: () => 'changed' })
    const api = apiFor(['usage'])
    api.slashCommands.register({ name: 'hi', run: (args) => `hello ${args}` })
    expect(await api.slashCommands.run('hi', 'there')).toBe('hello there')
    expect(await api.slashCommands.run('usage')).toBe('12%')
    await expect(api.slashCommands.run('mode', 'auto')).rejects.toThrow(/can't be run/)
    await expect(apiFor([], 'other').slashCommands.run('usage')).rejects.toThrow(/needs "usage"/)
    // A plugin can't offer its command to the others.
    apiFor([], 'third').slashCommands.register({ name: 'mine', pluginAccess: null, run: () => 'x' })
    await expect(api.slashCommands.run('mine')).rejects.toThrow(/can't be run/)
  })
})

describe('running programs', () => {
  const ran: ProgramRequest[] = []
  const withPrograms = (permissions: PluginManifest['permissions']) =>
    createApi({ name: 'gh', manifest: { name: 'gh', permissions }, dir: null, builtIn: false }, new FakeFs({}), async (request) => {
      ran.push(request)
      return { code: 0, stdout: 'ok', stderr: '', truncated: false }
    }).api

  beforeEach(() => {
    ran.length = 0
  })

  test('only the programs listed in plugin.json can be run', async () => {
    const api = withPrograms(['run:gh', 'pty'])
    expect((await api.programs.run('gh', ['api', 'user'])).stdout).toBe('ok')
    expect(ran).toEqual([{ program: 'gh', args: ['api', 'user'], cwd: null, input: null, timeoutMs: 30_000 }])
    await expect(api.programs.run('git', ['status'])).rejects.toThrow(/needs "run:git" in the "permissions" list of gh\/plugin.json/)
    expect(ran).toHaveLength(1)
  })

  test('a folder to run in must be inside the open folder', async () => {
    const api = withPrograms(['run:git'])
    useWorkspace().root = '/proj'
    await api.programs.run('git', [], { cwd: 'sub', input: 'text', timeoutMs: 5 })
    expect(ran[0]).toMatchObject({ cwd: '/proj/sub', input: 'text', timeoutMs: 5 })
    await expect(api.programs.run('git', [], { cwd: '/elsewhere' })).rejects.toThrow(/outside the open folder/)
  })

  test('permissions are read from the manifest, and a bad value is ignored', () => {
    expect(permissionsOf({ name: 'p', permissions: ['fs', 'run:gh', 'fs', 7 as unknown as 'fs'] })).toEqual(['fs', 'run:gh'])
    expect(permissionsOf({ name: 'p', permissions: 'run:gh' as unknown as [] })).toEqual([])
  })

  test('approval names the programs, and is asked again when a plugin wants another', async () => {
    const requests: ApprovalRequest[] = []
    let agree = true
    loader = new PluginLoader(source, async (_, __, request) => (requests.push(request), agree), 5)
    let activated = 0
    const module = { activate: () => void activated++ }
    source.add('prs', module, { permissions: ['run:gh'] })
    await boot()
    expect(requests).toEqual([{ permissions: ['run:gh'], again: false }])
    expect(useSettings().approvedPermissions('prs')).toEqual(['run:gh'])

    await loader.reload('prs') // nothing new: no question
    expect(requests).toHaveLength(1)

    source.add('prs', module, { permissions: ['run:gh', 'run:git'] })
    agree = false
    await loader.reload('prs')
    expect(requests[1]).toEqual({ permissions: ['run:git'], again: true })
    expect(registry.record('prs')?.state).toBe('disabled')
    expect(activated).toBe(2) // the new version never ran
    expect(useSettings().approvedPermissions('prs')).toEqual(['run:gh'])

    agree = true
    await loader.setEnabled('prs', true) // turning it on asks again, rather than agreeing for the user
    expect(requests[2]).toEqual({ permissions: ['run:git'], again: true })
    expect(registry.record('prs')?.state).toBe('active')
    expect(useSettings().approvedPermissions('prs')).toEqual(['run:gh', 'run:git'])
  })

  test('any new permission is asked about, not only a program', async () => {
    const requests: ApprovalRequest[] = []
    loader = new PluginLoader(source, async (_, __, request) => (requests.push(request), true), 5)
    const module = { activate: () => {} }
    source.add('pet', module)
    await boot()
    source.add('pet', module, { permissions: ['ui'] })
    await loader.reload('pet')
    expect(requests).toEqual([
      { permissions: [], again: false },
      { permissions: ['ui'], again: true },
    ])
  })

  test('a plugin allowed before permissions were recorded keeps what it had, but not new programs', async () => {
    // As an earlier Tinkr left settings.json.
    useSettings().data = { plugins: { approved: { prs: true }, programs: { prs: ['gh'] } } }
    const requests: ApprovalRequest[] = []
    loader = new PluginLoader(source, async (_, __, request) => (requests.push(request), true), 5)
    source.add('prs', { activate: () => {} }, { permissions: ['agent', 'run:gh', 'run:git'] })
    await boot()
    expect(requests).toEqual([{ permissions: ['run:git'], again: true }])
    expect(useSettings().approvedPermissions('prs')).toEqual(['agent', 'run:gh', 'run:git'])
    expect(useSettings().approvedPrograms('prs')).toEqual([])
  })

  test('a plugin that needs a newer Tinkr says so, without being asked about or run', async () => {
    source.add('future', { activate: () => {} }, { minTinkr: '99.0.0' })
    await boot()
    expect(asked).toEqual([])
    expect(source.imports).toEqual([])
    expect(registry.record('future')).toMatchObject({ state: 'error', error: expect.stringContaining('needs Tinkr 99.0.0 or newer') })
  })

  test('minimum versions compare by number', () => {
    expect(versionProblem(undefined, '0.2.0')).toBeNull()
    for (const fine of ['0.2.0', '0.2', '0.1.9', '0.0.10']) expect(versionProblem(fine, '0.2.0')).toBeNull()
    for (const newer of ['0.2.1', '0.10.0', '1.0']) expect(versionProblem(newer, '0.2.0')).toContain('or newer')
    expect(versionProblem('0.10.0', '0.9.0')).toContain('or newer')
    for (const nonsense of ['new', '2', 2]) expect(versionProblem(nonsense, '0.2.0')).toContain('should be a version')
  })

  test('a plugin turned on before it asked for programs is asked at the next start, not silently allowed', async () => {
    useSettings().setApproval('prs', true)
    source.add('prs', { activate: () => {} }, { permissions: ['run:gh'] })
    await loader.loadFromDisk()
    expect(registry.record('prs')?.state).toBe('awaiting-approval')
    expect(asked).toEqual([])
    await loader.askPending()
    expect(asked).toEqual(['prs'])
  })

  test('the question says what is being agreed to', () => {
    const manifest: PluginManifest = { name: 'prs', displayName: 'PRs', permissions: ['agent', 'ui', 'run:gh'] }
    const first = approvalPrompt(manifest, '/p/prs', { permissions: ['agent', 'ui', 'run:gh'], again: false })
    expect(first.message).toContain('send messages to Claude, in any of your chats, and read the conversation (agent)')
    expect(first.message).toContain('including its text, draw over Tinkr, and move or restyle its parts (ui)')
    expect(first.message).toContain('with your saved logins, with any arguments: gh')
    expect(first.message).toContain('trusted code')
    const again = approvalPrompt(manifest, '/p/prs', { permissions: ['ui'], again: true })
    expect(again).toMatchObject({ okLabel: 'Allow' })
    expect(again.message).toContain("you haven't approved yet")
    expect(again.message).not.toContain('saved logins')
    expect(approvalPrompt({ name: 'x' }, '/p/x', { permissions: [], again: false }).message).not.toContain('It asks to')
  })
})

describe('keys and URLs', () => {
  test('key events match normalized bindings (Cmd counts as Ctrl; letters by physical key)', () => {
    const ev = (key: string, code: string, mods: Partial<KeyboardEvent> = {}) =>
      ({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, key, code, ...mods }) as KeyboardEvent
    expect(keybindingOf(ev('P', 'KeyP', { ctrlKey: true, shiftKey: true }))).toBe(normalizeKeybinding('Ctrl+Shift+P'))
    expect(keybindingOf(ev('o', 'KeyO', { metaKey: true }))).toBe(normalizeKeybinding('Cmd+O'))
    expect(keybindingOf(ev('¡', 'Digit1', { ctrlKey: true, altKey: true }))).toBe(normalizeKeybinding('Ctrl+Alt+1'))
    expect(keybindingOf(ev('`', 'Backquote', { ctrlKey: true }))).toBe(normalizeKeybinding('Ctrl+`'))
  })

  test('plugin file URLs: one escaped segment per path part, the version in front', () => {
    expect(pluginFileUrl('http://tinkr-plugin.localhost', 'notes', 3, 'index.js')).toBe('http://tinkr-plugin.localhost/notes/3/index.js')
    expect(pluginFileUrl('tinkr-plugin://localhost', 'notes', 4, './lib\\my file.js')).toBe('tinkr-plugin://localhost/notes/4/lib/my%20file.js')
  })
})

describe('plugins installed from git', () => {
  const from = { url: 'https://example.com/notes', ref: 'v1', refType: 'tag', commit: 'abcdef0123456789' } as const

  test('the question names where the plugin came from', async () => {
    const requests: ApprovalRequest[] = []
    const asking = new PluginLoader(source, async (_, __, request) => (requests.push(request), true), 5)
    useSettings().setSource('notes', { ...from })
    source.add('notes', { activate: () => {} })
    await asking.loadFromDisk()
    await asking.askPending()
    expect(requests[0].source).toEqual(from)
    const prompt = approvalPrompt({ name: 'notes' }, '/p/notes', requests[0])
    expect(prompt.title).toBe('Install plugin')
    expect(prompt.message).toContain('https://example.com/notes')
    expect(prompt.message).toContain('tag v1, commit abcdef0')
    expect(prompt.message).toContain('trusted code')
  })

  test("changes to git's own files don't reload the plugin", async () => {
    source.add('notes', { activate: () => {} })
    await boot()
    source.onChange([`${source.dir}/notes/.git/FETCH_HEAD`, `${source.dir}/notes/.git`])
    await tick()
    expect(source.imports).toHaveLength(1)
  })

  test('removing stops the plugin before deleting it, and forgets it', async () => {
    const order: string[] = []
    source.add('notes', { activate: () => {}, deactivate: () => void order.push('stopped') })
    await boot()
    await loader.uninstall('notes', async () => void order.push('deleted'))
    expect(order).toEqual(['stopped', 'deleted'])
    expect(registry.record('notes')).toBeUndefined()
  })

  test("a plugin that can't be deleted is loaded again", async () => {
    source.add('notes', { activate: () => {} })
    await boot()
    await expect(loader.uninstall('notes', async () => { throw new Error('in use') })).rejects.toThrow('in use')
    expect(registry.record('notes')?.state).toBe('active')
  })

  test('deleting the folder by hand drops the record of where it came from', async () => {
    source.add('notes', { activate: () => {} })
    await boot()
    useSettings().setSource('notes', { ...from })
    source.manifests.delete('notes')
    source.touch('notes')
    await tick()
    expect(useSettings().source('notes')).toBeUndefined()
  })
})

describe('the terminal for plugins', () => {
  const spawned: PtyOptions[] = []
  const written: string[] = []
  let exit: (code: number) => void = () => {}

  /** A terminal store whose shells start at once, as the terminal's view would have them. */
  function terminals() {
    const term = useTerminal()
    spawned.length = written.length = 0
    term.configure({
      pty: {
        async spawn(options: PtyOptions, handlers: PtyHandlers) {
          spawned.push(options)
          exit = handlers.onExit
          return { id: 1, pid: 2, shellName: 'powershell', write: async (data) => void written.push(data), resize: async () => {}, kill: async () => {} }
        },
      },
    })
    return term
  }
  const startActive = () => useTerminal().start(useTerminal().activeKey!, { cols: 80, rows: 24 }, { onData() {}, onExit() {} })
  const apiFor = (permissions: PluginManifest['permissions'], dir: string | null = '/home/me/.config/tinkr/plugins/fetch') =>
    createApi({ name: 'fetch', manifest: { name: 'fetch', permissions }, dir, builtIn: false })

  test('create() gives a handle that types into its own terminal, until that closes', async () => {
    const term = terminals()
    useWorkspace().root = '/proj'
    const { api } = apiFor(['pty'])
    const created = api.terminal.create()
    await startActive()
    const handle = await created
    expect(handle).toMatchObject({ cwd: '/proj', shell: 'powershell' })

    term.create('/proj') // another tab in front
    await handle.sendText('ls\r')
    expect(written).toEqual(['ls\r'])

    exit(1)
    await expect(handle.sendText('more')).rejects.toThrow(/closed, or its shell has exited/)
    term.close(handle.id)
    await expect(handle.sendText('more')).rejects.toThrow(/closed/)
  })

  test('onDidStart hears of every terminal until the plugin is unloaded', async () => {
    const term = terminals()
    const handle = apiFor(['pty'])
    const heard: string[] = []
    handle.api.terminal.onDidStart((t) => heard.push(t.cwd))
    term.create('/by-hand')
    await startActive()
    handle.disposeAll()
    term.create('/later')
    await startActive()
    expect(heard).toEqual(['/by-hand'])
  })

  test('startup needs its own permission, and "pty" alone doesn’t give it', () => {
    terminals()
    expect(() => apiFor(['pty']).api.terminal.registerStartup({ env: { A: 'b' } })).toThrow(/"pty:startup"/)
    const only = apiFor(['pty:startup']).api
    expect(() => only.terminal.sendText('x')).toThrow(/"pty"/)
    expect(() => only.terminal.onDidStart(() => {})).toThrow(/"pty"/)
    only.terminal.registerStartup({ env: { A: 'b' } })
  })

  test('a registered startup reaches new shells, is logged, and goes when the plugin does', async () => {
    const term = terminals()
    const handle = apiFor(['pty:startup'])
    handle.api.terminal.registerStartup({ powershell: 'scripts/hello.ps1', env: { FETCH: 'on' } })
    expect(registry.log.map((l) => l.text)).toContain('runs scripts/hello.ps1 in new PowerShell terminals')
    term.create('/p')
    await startActive()
    expect(spawned[0]).toMatchObject({ startup: ['/home/me/.config/tinkr/plugins/fetch/scripts/hello.ps1'], env: { FETCH: 'on' } })

    handle.disposeAll()
    handle.api.terminal.registerStartup({ env: { LATE: '1' } }) // after unload: ignored
    term.create('/p')
    await startActive()
    expect(spawned[1]).toMatchObject({ startup: [], env: {} })
  })

  test('a startup script has to be a .ps1 file inside the plugin’s folder', () => {
    expect(startupScript('C:\\p\\fetch', './a/b.PS1')).toBe('C:\\p\\fetch\\a\\b.PS1')
    for (const bad of ['../x.ps1', 'a/../../x.ps1', '/x.ps1', '\\x.ps1', 'C:\\x.ps1', 'C:x.ps1', 'a\nb.ps1', 'x.sh', 'x.ps1/..', '', 5]) {
      expect(() => startupScript('/p/fetch', bad)).toThrow(/registerStartup/)
    }
    expect(() => startupScript(null, 'a.ps1')).toThrow(/folder/)
  })

  test('a startup script for other shells has to be a .sh file inside the plugin’s folder', () => {
    expect(startupScript('/p/fetch', 'scripts/hello.sh', 'sh')).toBe('/p/fetch/scripts/hello.sh')
    for (const bad of ['../x.sh', '/x.sh', 'x.ps1', '.sh', 'a\nb.sh', 7]) {
      expect(() => startupScript('/p/fetch', bad, 'sh')).toThrow(/registerStartup: "sh"/)
    }
  })

  test('both kinds of script can be registered together', async () => {
    const term = terminals()
    apiFor(['pty:startup']).api.terminal.registerStartup({ powershell: 'hello.ps1', sh: 'hello.sh' })
    expect(registry.log.map((l) => l.text)).toContain('runs hello.sh in new terminals on Linux and macOS')
    term.create('/p')
    await startActive()
    expect(spawned[0]).toMatchObject({
      startup: ['/home/me/.config/tinkr/plugins/fetch/hello.ps1', '/home/me/.config/tinkr/plugins/fetch/hello.sh'],
    })
  })

  test('variables need a usable name and a text value, and are copied', () => {
    const env = { A: '1', B: '' }
    const copy = startupEnv(env)
    env.A = 'changed'
    expect(copy).toEqual({ A: '1', B: '' })
    expect(startupEnv(undefined)).toEqual({})
    for (const bad of [{ '': 'x' }, { 'A=B': 'x' }, { A: 5 }, { A: 'x\0y' }, ['A'], 'A=1', null]) {
      expect(() => startupEnv(bad)).toThrow(/registerStartup/)
    }
  })

  test('the approval question explains the startup permission', () => {
    const prompt = approvalPrompt({ name: 'fetch' }, '/p/fetch', { permissions: ['pty:startup'], again: false })
    expect(prompt.message).toContain('every terminal you open')
    expect(prompt.message).toContain('(pty:startup)')
  })
})

describe('themes a plugin changes', () => {
  const make = () => createApi({ name: 'p', manifest: { name: 'p' }, dir: null, builtIn: false })

  test('set() replaces the theme where it was; after dispose it does nothing', () => {
    const { api } = make()
    const first = api.themes.register({ id: 'a', name: 'A', kind: 'dark', tokens: { accent: '#111' } })
    api.themes.register({ id: 'b', name: 'B', kind: 'dark' })
    const ids = () => registry.themes.map((t) => t.id)
    first.set({ id: 'a', name: 'A2', kind: 'light', tokens: { accent: '#222' } })
    expect(ids()).toEqual(['p.a', 'p.b'])
    expect(registry.themes[0]).toMatchObject({ name: 'A2', kind: 'light', tokens: { accent: '#222' } })

    expect(() => first.set({ id: 'c', name: 'C', kind: 'dark' })).toThrow(/can't change a theme's id/)
    expect(() => first.set({ id: 'a', name: 'A3', kind: 'blue' as 'dark' })).toThrow(/"kind"/)
    expect(registry.themes[0].name).toBe('A2') // a refused change leaves it as it was

    first.dispose()
    first.set({ id: 'a', name: 'gone', kind: 'dark' })
    expect(ids()).toEqual(['p.b'])
    // The old handle can't remove a theme registered under the same id since.
    api.themes.register({ id: 'a', name: 'again', kind: 'dark' })
    first.dispose()
    expect(ids()).toEqual(['p.b', 'p.a'])
  })

  test('current() is the theme in use, and "system" while the chosen one isn’t there or in safe mode', () => {
    const { api } = make()
    useSettings().setAppValue('appearance.theme', 'p.a')
    expect(api.themes.current()).toBe('system')
    api.themes.register({ id: 'a', name: 'A', kind: 'dark' })
    expect(api.themes.current()).toBe('p.a')
    registry.safeMode = 'asked'
    expect(api.themes.current()).toBe('system')
  })
})

describe('seeing other plugins', () => {
  test('lists them without any permission, and says when that changes', async () => {
    let seen: TinkrApi | null = null
    let changes = 0
    source.add('watcher', {
      activate(api) {
        seen = api
        api.plugins.onDidChange(() => changes++)
      },
    })
    await boot()
    await tick()
    expect(seen!.plugins.list()).toEqual([{ name: 'watcher', displayName: 'watcher', builtIn: false, state: 'active' }])

    changes = 0
    source.add('notes', { activate: () => {} }, { displayName: 'Notes', version: '1.0.0', description: 7 as unknown as string, permissions: ['agent'] })
    await loader.reload('notes')
    await tick()
    expect(changes).toBeGreaterThan(0)
    // Only these fields: no permissions, folders, errors or settings, and only text from plugin.json.
    expect(seen!.plugins.list()[1]).toEqual({ name: 'notes', displayName: 'Notes', version: '1.0.0', builtIn: false, state: 'active' })

    changes = 0
    registry.addLog('notes', 'info', 'nothing a plugin can see')
    await tick()
    expect(changes).toBe(0)
    await loader.setEnabled('notes', false)
    await tick()
    expect(changes).toBeGreaterThan(0)
  })
})

describe('turning a plugin on for Claude', () => {
  const requests: ApprovalRequest[] = []
  let agree = true
  beforeEach(() => {
    requests.length = 0
    agree = true
    loader = new PluginLoader(source, async (_, __, request) => (requests.push(request), agree), 5)
    source.add('prs', { activate: () => {} }, { permissions: ['run:gh'] })
  })

  test('one the user declined gets the approval dialog again, and can be declined again', async () => {
    agree = false
    await boot()
    await loader.turnOn('prs')
    expect(requests).toEqual([
      { permissions: ['run:gh'], again: false },
      { permissions: ['run:gh'], again: false },
    ])
    expect(registry.record('prs')?.state).toBe('disabled')
    expect(source.imports).toEqual([])
    agree = true
    await loader.turnOn('prs')
    expect(registry.record('prs')?.state).toBe('active')
  })

  test('one turned off after being allowed comes back without a question', async () => {
    await boot()
    await loader.setEnabled('prs', false)
    await loader.turnOn('prs')
    expect(requests).toHaveLength(1)
    expect(registry.record('prs')?.state).toBe('active')
  })

  test('a "yes" with no record of what it covered is asked again, programs and all', async () => {
    useSettings().data = { plugins: { approved: { prs: false } } }
    await boot()
    expect(requests).toEqual([])
    await loader.turnOn('prs')
    expect(requests).toEqual([{ permissions: ['run:gh'], again: false }])
  })

  test('in safe mode it is the one plugin that runs', async () => {
    source.add('other', { activate: () => {} })
    await boot()
    await loader.setSafeMode('asked')
    await loader.turnOn('prs')
    expect(registry.record('prs')?.state).toBe('active')
    expect(registry.record('other')?.state).toBe('paused')
  })
})
