// The fs scope, terminals' shell and startup scripts, config.json and the sidecar command.
import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-ignore plain CommonJS
import { createScope } from '../src/scope.cjs'
// @ts-ignore
import { createFsHost } from '../src/fsHost.cjs'
// @ts-ignore
import { defaultShell, withStartupScripts } from '../src/pty.cjs'
// @ts-ignore
import { createConfig } from '../src/config.cjs'
// @ts-ignore
import { sidecarCommand } from '../src/sidecar.cjs'

const tmp = () => mkdtempSync(join(tmpdir(), 'tinkr-host-'))
describe('fs scope', () => {
  test('allows the config folder, opened folders and single files, and nothing else', () => {
    const a = tmp(), b = tmp(), c = tmp()
    const scope = createScope([a])
    expect(scope.allowed(join(a, 'x/y.txt'))).toBe(true)
    expect(scope.allowed(join(b, 'x'))).toBe(false)
    scope.allowDir(b)
    expect(scope.allowed(join(b, 'x'))).toBe(true)
    scope.allowFile(join(c, 'one.txt'))
    expect([scope.allowed(join(c, 'one.txt')), scope.allowed(join(c, 'two.txt'))]).toEqual([true, false])
    expect(scope.allowed(join(a, '..', 'elsewhere'))).toBe(false)
    expect(scope.allowed(a + '-sibling')).toBe(false) // whole folder names only
    expect(() => scope.guard('/etc/passwd')).toThrow()
    for (const d of [a, b, c]) rmSync(d, { recursive: true })
  })
  test('the host reads, writes and lists inside it and refuses outside; errors are plain strings', () => {
    const a = tmp()
    const host = createFsHost(createScope([a]), () => {})
    host.write(join(a, 'f.txt'), new TextEncoder().encode('hi'))
    expect(readFileSync(join(a, 'f.txt'), 'utf8')).toBe('hi')
    expect(host.readDir(a).map((e: { name: string }) => e.name)).toEqual(['f.txt'])
    expect(host.exists('/etc/passwd')).toBe(false)
    expect(() => host.read('/etc/passwd')).toThrow('forbidden path')
    try { host.read(join(a, 'missing')) } catch (e) { expect(typeof e).toBe('string'); expect(e as string).toContain('ENOENT') }
    rmSync(a, { recursive: true })
  })
  test.todo('a symlink inside an allowed folder that points outside it (Tauri follows it too; decide whether to refuse)')
})

describe('terminal shell', () => {
  test('the shell is $SHELL (a login shell on macOS), else /bin/sh; PowerShell on Windows', () => {
    expect(defaultShell('linux', { SHELL: '/usr/bin/zsh' })).toEqual({ file: '/usr/bin/zsh', args: [] })
    expect(defaultShell('linux', {})).toEqual({ file: '/bin/sh', args: [] })
    expect(defaultShell('darwin', { SHELL: '/bin/zsh' })).toEqual({ file: '/bin/zsh', args: ['-l'] })
    expect(defaultShell('win32', { PATH: '' }).file).toBe('powershell.exe')
  })
  test('startup scripts: .sh through /bin/sh before the shell, .ps1 for PowerShell, others ignored', () => {
    const z = { file: '/usr/bin/zsh', args: ['-l'] }
    const r = withStartupScripts(z, ['/p/a.sh', '/p/b.ps1', '/p/c.SH'], 'linux')
    expect(r.file).toBe('/bin/sh')
    expect(r.args.slice(0, 2)).toEqual(['-c', expect.stringContaining('exec "$@"')])
    expect(r.args.slice(2)).toEqual(['sh', '/usr/bin/zsh', '-l'])
    expect(r.env.TINKR_STARTUP).toBe('/p/a.sh\n/p/c.SH')
    const ps = withStartupScripts({ file: 'pwsh.exe', args: ['-NoLogo'] }, ['/p/a.sh', 'C:\\p\\b.ps1'], 'win32')
    expect([ps.file, ps.args.slice(0, 2), ps.env.TINKR_STARTUP]).toEqual(['pwsh.exe', ['-NoLogo', '-NoExit'], 'C:\\p\\b.ps1'])
    expect(withStartupScripts(z, ['/p/a.ps1'], 'linux')).toEqual({ ...z, env: {} })
    expect(withStartupScripts({ file: 'cmd.exe', args: [] }, ['/p/a.sh'], 'win32').env).toEqual({})
  })
})

describe('config.json', () => {
  test('remembers the last project, keeps recents unique and newest first, drops folders that are gone', () => {
    const base = tmp(), p1 = join(base, 'one'), p2 = join(base, 'two')
    mkdirSync(p1); mkdirSync(p2)
    const c = createConfig(join(base, 'cfg'))
    expect(c.get()).toEqual({ lastProject: null, recentProjects: [] })
    c.remember(p1); c.remember(p2); c.remember(p1)
    expect(c.get()).toEqual({ lastProject: p1, recentProjects: [p1, p2] })
    rmSync(p2, { recursive: true })
    expect(c.get().recentProjects).toEqual([p1])
    writeFileSync(join(base, 'cfg', 'config.json'), '{ broken')
    expect(c.get()).toEqual({ lastProject: null, recentProjects: [] })
    rmSync(base, { recursive: true })
  })
})

test('the sidecar is the compiled exe when given, else the source run with bun', () => {
  expect(sidecarCommand('/repo', { TINKR_SIDECAR_EXE: '/x/tinkr-sidecar' })).toEqual({ cmd: '/x/tinkr-sidecar', args: [] })
  expect(sidecarCommand('/repo', {})).toEqual({ cmd: 'bun', args: [join('/repo', 'sidecar', 'src', 'main.ts')] })
})

test('the window is see-through except on Windows, where it has to snap to screen edges', async () => {
  // @ts-ignore plain CommonJS
  const { windowSurface } = await import('../src/effects.cjs')
  expect(windowSurface('linux', {}, '7.1.2')).toEqual({ transparent: true, backgroundColor: '#00000000' })
  expect(windowSurface('linux', { TINKR_OPAQUE: '1' }, '7.1.2')).toEqual({ transparent: false, backgroundColor: '#000000' })
  // Windows 11 22H2 and later shows its materials through a clear background.
  expect(windowSurface('win32', {}, '10.0.22631')).toEqual({ transparent: false, backgroundColor: '#00000000' })
  expect(windowSurface('win32', {}, '10.0.19045')).toEqual({ transparent: false, backgroundColor: '#000000' })
  expect(windowSurface('win32', { TINKR_OPAQUE: '1' }, '10.0.22631')).toEqual({ transparent: false, backgroundColor: '#000000' })
})
