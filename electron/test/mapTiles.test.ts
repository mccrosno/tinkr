// Ported from the tests in src-tauri/src/map_tiles.rs.
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-ignore plain CommonJS
import * as t from '../src/mapTiles.cjs'

const OSM = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const png = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.from('rest')])

describe('map tiles', () => {
  test('fills in a tile address', () => {
    expect(t.tileUrl(OSM, 3, 4, 5).href).toBe('https://tile.openstreetmap.org/3/4/5.png')
    expect(() => t.tileUrl('https://a.example.com/t/{z}/{x}/{y}.png?key=abc', 0, 0, 0)).not.toThrow()
  })
  test('refuses addresses that are not tiles on the public web', () => {
    for (const bad of [
      'http://tile.openstreetmap.org/{z}/{x}/{y}.png', 'file:///C:/{z}/{x}/{y}.png', 'https://tile.openstreetmap.org/{z}/{x}.png',
      'https://tile.openstreetmap.org/{z}/{x}/{y}/{y}.png', 'https://tile.openstreetmap.org/{z}/{x}/{y}.png{s}',
      'https://user:pw@tile.openstreetmap.org/{z}/{x}/{y}.png', 'https://tile.openstreetmap.org:8443/{z}/{x}/{y}.png',
      'https://localhost/{z}/{x}/{y}.png', 'https://printer/{z}/{x}/{y}.png', 'https://nas.local/{z}/{x}/{y}.png',
      'https://127.0.0.1/{z}/{x}/{y}.png', 'https://2130706433/{z}/{x}/{y}.png', 'https://0x7f.1/{z}/{x}/{y}.png',
      'https://10.0.0.8/{z}/{x}/{y}.png', 'https://192.168.1.1/{z}/{x}/{y}.png', 'https://169.254.169.254/{z}/{x}/{y}.png',
      'https://[::1]/{z}/{x}/{y}.png', 'https://[::ffff:192.168.0.1]/{z}/{x}/{y}.png', 'https://[fd00::1]/{z}/{x}/{y}.png', 'https://[fe80::1]/{z}/{x}/{y}.png',
    ]) expect(() => t.tileUrl(bad, 1, 0, 0), `${bad} should be refused`).toThrow()
    expect(() => t.tileUrl(`https://example.com/${'a'.repeat(600)}/{z}/{x}/{y}`, 0, 0, 0)).toThrow()
  })
  test('refuses tiles that do not exist', () => {
    expect(() => t.tileUrl(OSM, 20, 0, 0)).toThrow()
    expect(() => t.tileUrl(OSM, 2, 4, 0)).toThrow()
    expect(() => t.tileUrl(OSM, 2, 0, 4)).toThrow()
    expect(() => t.tileUrl(OSM, 2, -1, 0)).toThrow()
    expect(() => t.tileUrl(OSM, 2, 1.5, 0)).toThrow()
    expect(() => t.tileUrl(OSM, 19, 2 ** 19 - 1, 0)).not.toThrow()
  })
  test('tells public addresses from private ones', () => {
    for (const ip of ['1.1.1.1', '151.101.2.217', '2a04:4e42::347', '2606:4700::1111']) expect(t.isPublicIp(ip), `${ip} is public`).toBe(true)
    for (const ip of ['0.0.0.0', '127.0.0.53', '10.1.2.3', '100.64.0.1', '172.16.0.1', '172.31.255.255', '192.168.0.1', '169.254.169.254', '224.0.0.1', '255.255.255.255', '::', '::1', 'fc00::1', 'fe80::1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2002:c0a8:101::1', '2001:db8::1', '2001:0:1::1', 'not an address', '']) expect(t.isPublicIp(ip), `${ip} is private`).toBe(false)
    expect(t.isPublicIp('::ffff:8.8.8.8')).toBe(true)
  })
  test('keeps tiles as long as the server says', () => {
    expect(t.keepFor('max-age=86400, stale-while-revalidate=604800')).toBe(86400)
    expect(t.keepFor('public, no-store')).toBeNull()
    expect(t.keepFor('no-cache')).toBeNull()
    expect(t.keepFor('max-age=0')).toBeNull()
    expect(t.keepFor('max-age=999999999')).toBe(t.MAX_KEEP)
    expect(t.keepFor(null, 'Sun, 06 Nov 1994 10:49:37 GMT', 'Sun, 06 Nov 1994 08:49:37 GMT')).toBe(7200)
    expect(t.keepFor(null, 'Sun, 06 Nov 1994 08:49:37 GMT', 'Sun, 06 Nov 1994 09:49:37 GMT')).toBeNull()
    expect(t.keepFor(null, null, null)).toBe(t.WEEK)
    expect(t.keepFor('public', 'garbage', null)).toBe(t.WEEK)
  })
  test('reads HTTP dates', () => {
    expect(t.httpDate('Sun, 06 Nov 1994 08:49:37 GMT')).toBe(784111777)
    expect(t.httpDate('Thu, 01 Jan 1970 00:00:00 GMT')).toBe(0)
    expect(t.httpDate('Tue, 29 Feb 2028 12:00:00 GMT')).toBe(1835438400)
    expect(t.httpDate('Sunday, 06-Nov-94 08:49:37 GMT')).toBeNull()
    expect(t.httpDate('Sun, 06 Nov 1994 08:49:37 PST')).toBeNull()
  })
  test('knows pictures by their bytes', () => {
    expect(t.sniff(png)).toBe(t.Kind.Png)
    expect(t.sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(t.Kind.Jpeg)
    expect(t.sniff(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1'))).toBe(t.Kind.Webp)
    expect(t.sniff(Buffer.from('<svg xmlns='))).toBeNull()
    expect(t.kindFromType('image/png; charset=binary')).toBe(t.Kind.Png)
    expect(t.kindFromType('image/svg+xml')).toBeNull()
    expect(t.kindFromType('text/html')).toBeNull()
  })
  test('cached tiles are read back only while fresh and for their own address', () => {
    const url = 'https://tile.openstreetmap.org/1/0/0.png'
    const saved = t.encodeCached(url, 1000, t.Kind.Png, png)
    expect(t.decodeCached(saved, url, 999)).toEqual({ kind: t.Kind.Png, body: png })
    expect(t.decodeCached(saved, url, 1000)).toBeNull()
    expect(t.decodeCached(saved, 'https://tile.openstreetmap.org/1/0/1.png', 999)).toBeNull()
    expect(t.decodeCached(Buffer.from('TKTILE1\n5'), url, 0)).toBeNull()
    expect(t.fileName(url)).not.toBe(t.fileName('https://tile.openstreetmap.org/1/1/0.png'))
    expect(t.fileName(url)).toMatch(/^[0-9a-f]{16}\.tile$/)
  })
  test('the name lookup refuses a name with any private address and connects only to what was checked', async () => {
    const ask = (found: { address: string; family: number }[], options: object = {}) => new Promise<[unknown, unknown]>((done) => t.publicOnlyLookup(async () => found)('h.example', options, (e: unknown, a: unknown) => done([e, a])))
    const [e1] = await ask([{ address: '1.1.1.1', family: 4 }, { address: '10.0.0.1', family: 4 }])
    expect(String(e1)).toContain("can't load from this computer")
    const [, one] = await ask([{ address: '1.1.1.1', family: 4 }])
    expect(one).toBe('1.1.1.1')
    const [, all] = await ask([{ address: '1.1.1.1', family: 4 }], { all: true })
    expect(all).toEqual([{ address: '1.1.1.1', family: 4 }])
    expect((await ask([]))[0]).toBeTruthy()
  })
  test('redirects stay on the same site, over https, a few times', () => {
    const u = (s: string) => new URL(s)
    expect(() => t.checkRedirect([u('https://a.example.com/1')], u('https://a.example.com/2'))).not.toThrow()
    expect(() => t.checkRedirect([u('https://a.example.com/1')], u('https://b.example.com/2'))).toThrow('another site')
    expect(() => t.checkRedirect([u('https://a.example.com/1')], u('http://a.example.com/2'))).toThrow('https')
    expect(() => t.checkRedirect([1, 2, 3, 4].map((i) => u(`https://a.example.com/${i}`)), u('https://a.example.com/9'))).toThrow('too many times')
  })
  test('serves from the cache, fetches once, honours no-store, and limits requests at once', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tinkr-tiles-'))
    let calls = 0, live = 0, most = 0
    const fake = (keep: number | null) => async () => { calls++; live++; most = Math.max(most, live); await new Promise((r) => setTimeout(r, 20)); live--; return { kind: t.Kind.Png, body: png, keep } }
    const tile = t.createMapTiles({ cacheDir: dir, download: fake(3600) })
    const first = await tile({ address: OSM, z: 1, x: 0, y: 0 })
    expect([first[0], first.subarray(1).equals(png)]).toEqual([0, true])
    await tile({ address: OSM, z: 1, x: 0, y: 0 })
    expect(calls).toBe(1)
    expect(readdirSync(dir).length).toBe(1)
    await Promise.all([0, 1].flatMap((x) => [0, 1].map((y) => tile({ address: OSM, z: 1, x, y: y + 0 }))))
    expect(most).toBeLessThanOrEqual(2)
    const dir2 = mkdtempSync(join(tmpdir(), 'tinkr-tiles-'))
    const none = t.createMapTiles({ cacheDir: dir2, download: fake(null) })
    await none({ address: OSM, z: 1, x: 0, y: 0 }); await none({ address: OSM, z: 1, x: 0, y: 0 })
    expect(readdirSync(dir2).length).toBe(0)
    await expect(tile({ address: 'http://x/{z}/{x}/{y}', z: 1, x: 0, y: 0 })).rejects.toBe('map tiles load only over https')
    rmSync(dir, { recursive: true }); rmSync(dir2, { recursive: true })
  })
})
