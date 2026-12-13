// Ported from the tests in src-tauri/src/plugins.rs.
import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-expect-error plain CommonJS
import { contentType, resolve, resolveIn, serve } from '../src/pluginScheme.cjs'

const root = join('/plugins')
describe('tinkr-plugin paths', () => {
  test('resolves plain paths and skips the version', () => {
    expect(resolve(root, '/notes/3/index.js')).toBe(join(root, 'notes', 'index.js'))
    expect(resolve(root, '/notes/3/lib/a%20b.js')).toBe(join(root, 'notes', 'lib', 'a b.js'))
  })
  test('refuses anything that could leave the folder', () => {
    for (const bad of ['/notes/1/../secret.txt', '/notes/1/%2e%2e/secret.txt', '/../1/x.js', '/.hidden/1/x.js', '/notes/1/a%2F..%2F..%2Fx', '/notes/1/C:%5Cwin.ini', '/notes/1/', '/notes', '/notes/1/%00x', '/notes/1/a%5C..%5Cb']) {
      expect(resolve(root, bad)).toBeNull()
    }
  })
  test('looks in themes for a plugin that is not in plugins', () => {
    const base = mkdtempSync(join(tmpdir(), 'tinkr-resolve-'))
    const [plugins, themes] = [join(base, 'plugins'), join(base, 'themes')]
    for (const f of [join(plugins, 'notes'), join(plugins, 'both'), join(themes, 'both'), join(themes, 'dawn')]) mkdirSync(f, { recursive: true })
    expect(resolveIn(plugins, themes, '/dawn/1/index.js')).toBe(join(themes, 'dawn', 'index.js'))
    expect(resolveIn(plugins, themes, '/notes/1/index.js')).toBe(join(plugins, 'notes', 'index.js'))
    expect(resolveIn(plugins, themes, '/both/1/index.js')).toBe(join(plugins, 'both', 'index.js'))
    expect(resolveIn(plugins, themes, '/../1/x.js')).toBeNull()
    rmSync(base, { recursive: true })
  })
  test('serves fonts with their types', () => {
    expect(contentType('fonts/a.WOFF2')).toBe('font/woff2')
    expect(contentType('a.ttf')).toBe('font/ttf')
    expect(contentType('a.unknown')).toBe('application/octet-stream')
  })
  test('answers 200, 404 and 400, with CORS and no caching', async () => {
    const base = mkdtempSync(join(tmpdir(), 'tinkr-serve-'))
    mkdirSync(join(base, 'plugins', 'p'), { recursive: true }); mkdirSync(join(base, 'themes'))
    writeFileSync(join(base, 'plugins', 'p', 'index.js'), 'export default 1')
    const get = (u: string) => serve(join(base, 'plugins'), join(base, 'themes'), 'tinkr-plugin://localhost' + u)
    const ok = get('/p/1/index.js')
    expect([ok.status, ok.headers.get('content-type'), ok.headers.get('access-control-allow-origin'), ok.headers.get('cache-control')]).toEqual([200, 'text/javascript', '*', 'no-store'])
    expect(await ok.text()).toBe('export default 1')
    expect(get('/p/1/missing.js').status).toBe(404)
    expect(get('/p/1/%2e%2e/x').status).toBe(400)
    rmSync(base, { recursive: true })
  })
})
