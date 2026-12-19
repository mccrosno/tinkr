// The commands the page can ask the main process for (src/handlers.cjs), built with the real file scope in a temporary folder and
// stand-ins for everything that needs Electron or a window.
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-ignore plain CommonJS
import { createHandlers } from '../src/handlers.cjs'
// @ts-ignore
import { createScope } from '../src/scope.cjs'
// @ts-ignore
import { createFsHost } from '../src/fsHost.cjs'

const tmp = () => mkdtempSync(join(tmpdir(), 'tinkr-handlers-'))

/** Handlers over a real scope and file host in `dir`, with spies where the app would act. */
function setup(dir: string, platform = 'linux') {
  const scope = createScope([dir])
  const pushed: unknown[][] = []
  const fsHost = createFsHost(scope, (...a: unknown[]) => pushed.push(a))
  const windowState = { closeHandler: false, destroying: false }
  const log: string[] = []
  const win = {
    close: () => log.push('close'),
    setBackgroundMaterial: (m: string) => log.push(`material ${m}`),
    setBackgroundColor: (c: string) => log.push(`color ${c}`),
    isMaximized: () => false,
  }
  const config = { remembered: [] as string[], remember(p: string) { this.remembered.push(p) }, get: () => ({ lastProject: null, recentProjects: [] }), forget() {} }
  const spawned: unknown[] = []
  const held: unknown[] = []
  const deps = {
    surfaceColor: '#00000000',
    configDir: dir,
    scope,
    fsHost,
    terminals: {},
    sidecar: { start: () => undefined, pid: () => null, send() {} },
    config,
    programJobs: { spawn: async (r: unknown) => (spawned.push(r), { id: 3, pid: undefined }), cancel: async () => {} },
    browser: {},
    mapTile: async () => new Uint8Array(),
    pointer: { hold: (r: { events: (m: unknown) => void }) => (held.push(r), 9) },
    stream: (...a: unknown[]) => pushed.push(a),
    win: () => win,
    windowState,
    electron: { app: { getPath: (name: string) => `/system/${name}` }, dialog: {}, shell: {}, nativeTheme: {}, nativeImage: {} },
    platform,
  }
  return { h: createHandlers(deps), scope, config, windowState, log, pushed, spawned, held }
}

describe('files', () => {
  test('fs.writeFile with createNew refuses to replace a file, and without it replaces', async () => {
    const dir = tmp()
    const { h } = setup(dir)
    const file = join(dir, 'a.txt')
    await h['fs.writeFile']({ path: file, data: 'one', createNew: true })
    expect(readFileSync(file, 'utf8')).toBe('one')
    try { await h['fs.writeFile']({ path: file, data: 'two', createNew: true }); throw new Error('should have refused') } catch (e) { expect(String(e)).toContain('EEXIST') }
    expect(readFileSync(file, 'utf8')).toBe('one')
    await h['fs.writeFile']({ path: file, data: new TextEncoder().encode('three') })
    expect(readFileSync(file, 'utf8')).toBe('three')
    rmSync(dir, { recursive: true })
  })

  test('fs.readText gives a string and fs.readFile gives bytes', async () => {
    const dir = tmp()
    const { h } = setup(dir)
    writeFileSync(join(dir, 'a.txt'), 'héllo')
    expect(await h['fs.readText']({ path: join(dir, 'a.txt') })).toBe('héllo')
    expect(new TextDecoder().decode(await h['fs.readFile']({ path: join(dir, 'a.txt') }))).toBe('héllo')
    rmSync(dir, { recursive: true })
  })

  test('fs.stat answers only what the contract promises', async () => {
    const dir = tmp()
    const { h } = setup(dir)
    writeFileSync(join(dir, 'a.txt'), 'abc')
    const s = await h['fs.stat']({ path: join(dir, 'a.txt') })
    expect(Object.keys(s).sort()).toEqual(['isDirectory', 'isFile', 'isSymlink', 'mtime', 'size'])
    expect([s.isFile, s.isDirectory, s.size, typeof s.mtime]).toEqual([true, false, 3, 'number'])
    rmSync(dir, { recursive: true })
  })

  test('outside the opened folders a read is refused with the forbidden-path text', async () => {
    const dir = tmp()
    const { h } = setup(dir)
    try { await h['fs.readText']({ path: join(tmpdir(), 'not-opened.txt') }); throw new Error('should have refused') } catch (e) { expect(String(e)).toContain('forbidden path') }
    rmSync(dir, { recursive: true })
  })

  test('project.open refuses what is not a folder, and otherwise allows it and remembers it', async () => {
    const dir = tmp(), other = tmp()
    const { h, scope, config } = setup(dir)
    writeFileSync(join(dir, 'file.txt'), 'x')
    try { await h['project.open']({ path: join(dir, 'file.txt') }); throw new Error('should have refused') } catch (e) { expect(String(e)).toContain('not a folder') }
    expect(scope.allowed(other)).toBe(false)
    expect(await h['project.open']({ path: other })).toBe(other)
    expect(scope.allowed(join(other, 'x'))).toBe(true)
    expect(config.remembered).toEqual([other])
    for (const d of [dir, other]) rmSync(d, { recursive: true })
  })
})

describe('streams', () => {
  test('program.spawn starts the job on the given stream and reports a missing pid as null', async () => {
    const dir = tmp()
    const { h, spawned } = setup(dir)
    const started = await h['program.spawn']({ program: 'gh', args: [], cwd: null, input: null, timeoutMs: null, stream: 1_000_005 })
    expect(started).toEqual({ id: 3, pid: null })
    expect(spawned).toEqual([{ program: 'gh', args: [], cwd: null, input: null, timeoutMs: null, channel: 1_000_005 }])
    rmSync(dir, { recursive: true })
  })

  test('pointer.hold sends its events down the given stream, numbered in order', async () => {
    const dir = tmp()
    const { h, held, pushed } = setup(dir)
    expect(await h['pointer.hold']({ area: { x: 0, y: 0, width: 1, height: 1 }, scale: 1, stream: 1_000_006 })).toBe(9)
    const events = (held[0] as { events: (m: unknown) => void }).events
    events({ type: 'push', dx: 1, dy: 2, time: 3 })
    events({ type: 'released', reason: 'escape' })
    expect(pushed).toEqual([
      [1_000_006, 0, { type: 'push', dx: 1, dy: 2, time: 3 }],
      [1_000_006, 1, { type: 'released', reason: 'escape' }],
    ])
    rmSync(dir, { recursive: true })
  })
})

describe('the window and the system', () => {
  test('the close guard is a switch, and destroy closes past it', async () => {
    const dir = tmp()
    const { h, windowState, log } = setup(dir)
    await h['window.setCloseGuard']({ enabled: true })
    expect(windowState).toEqual({ closeHandler: true, destroying: false })
    await h['window.destroy']()
    expect(windowState.destroying).toBe(true)
    expect(log).toEqual(['close'])
    rmSync(dir, { recursive: true })
  })

  test('the backdrop is a Windows 11 material, and only on Windows', async () => {
    const dir = tmp()
    const win = setup(dir, 'win32')
    for (const backdrop of ['clear', 'blur', 'acrylic', 'mica'] as const) await win.h['window.setBackdrop']({ backdrop })
    expect(win.log).toEqual(['material none', 'color #00000000', 'material acrylic', 'material acrylic', 'material mica'])
    const linux = setup(dir, 'linux')
    await linux.h['window.setBackdrop']({ backdrop: 'mica' })
    expect(linux.log).toEqual([])
    rmSync(dir, { recursive: true })
  })

  test('shell.openUrl only opens http, https and mailto addresses', async () => {
    const dir = tmp()
    const { h } = setup(dir)
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'C:\\Windows\\notepad.exe']) {
      try { await h['shell.openUrl']({ url }); throw new Error('should have refused') } catch (e) { expect(String(e)).toContain('not an address Tinkr opens') }
    }
    rmSync(dir, { recursive: true })
  })

  test('the two folder shortcuts', async () => {
    const dir = tmp()
    const { h } = setup(dir)
    expect(await h['path.home']()).toBe(homedir())
    expect(await h['path.downloads']()).toBe('/system/downloads')
    rmSync(dir, { recursive: true })
  })
})
