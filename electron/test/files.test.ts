// Ported from the data_file and export tests in src-tauri/src/config.rs, plus the picture helpers.
import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-ignore plain CommonJS
import { createNewZip, dataFile, newExport, readDataFile } from '../src/files.cjs'
// @ts-ignore
import { iconSide, rawFrame, rgbaToBgra } from '../src/images.cjs'
// @ts-ignore
import { createScope } from '../src/scope.cjs'

describe('data files', () => {
  test('reads only data files inside the folder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tinkr-data-'))
    const project = join(dir, 'project')
    mkdirSync(join(project, 'data'), { recursive: true })
    for (const name of ['project/data/a.CSV', 'project/.env', 'outside.csv']) writeFileSync(join(dir, name), 'x')
    expect(() => dataFile(project, 'data/a.CSV')).not.toThrow()
    expect(() => dataFile(project, '../outside.csv')).toThrow('outside')
    expect(() => dataFile(project, join(dir, 'outside.csv'))).toThrow('outside')
    expect(() => dataFile(project, '.env')).toThrow("isn't a CSV")
    expect(() => dataFile(project, 'missing.csv')).toThrow('there is no file')
    expect(() => dataFile(project, '//server/share/a.csv')).toThrow('network')
    expect(() => dataFile(project, '\\\\server\\share\\a.csv')).toThrow('network')
    // a link named .csv that leads out of the folder, or to a non-data file, is judged by where it leads
    symlinkSync(join(dir, 'outside.csv'), join(project, 'link.csv'))
    symlinkSync(join(project, '.env'), join(project, 'env.csv'))
    expect(() => dataFile(project, 'link.csv')).toThrow('outside')
    expect(() => dataFile(project, 'env.csv')).toThrow("isn't a CSV")
    expect(() => dataFile(project, 'data')).toThrow("isn't a CSV") // a folder
    const scope = createScope([])
    expect(() => readDataFile(scope, project, 'data/a.CSV')).toThrow("that folder isn't open")
    scope.allowDir(project)
    expect(readDataFile(scope, project, 'data/a.CSV').toString()).toBe('x')
    rmSync(dir, { recursive: true })
  })
  test('refuses a file over 20 MB', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tinkr-data-'))
    writeFileSync(join(dir, 'big.csv'), Buffer.alloc(20 * 1024 * 1024 + 1))
    expect(() => dataFile(dir, 'big.csv')).toThrow('larger than 20 MB')
    rmSync(dir, { recursive: true })
  })
})

describe('exports', () => {
  test('makes only a new zip at a full path, and lets the page write it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tinkr-export-'))
    const zip = join(dir, 'a.ZIP')
    expect(() => createNewZip(zip)).not.toThrow()
    expect(() => createNewZip(zip)).toThrow() // an existing file is left alone
    expect(() => createNewZip(join(dir, 'a.txt'))).toThrow('not a full path')
    expect(() => createNewZip('relative.zip')).toThrow('not a full path')
    const scope = createScope([])
    newExport(scope, join(dir, 'b.zip'))
    expect(scope.allowed(join(dir, 'b.zip'))).toBe(true)
    expect(scope.allowed(join(dir, 'c.zip'))).toBe(false)
    rmSync(dir, { recursive: true })
  })
})

describe('pictures', () => {
  test('an icon is a square RGBA picture between 8 and 256 pixels', () => {
    expect(iconSide(new Array(16 * 16 * 4).fill(0))).toBe(16)
    expect(iconSide(new Uint8Array(32 * 32 * 4))).toBe(32)
    for (const bad of [new Array(15 * 15 * 4 + 1).fill(0), new Array(16 * 17 * 4).fill(0), new Array(4 * 4 * 4).fill(0), new Array(300 * 300 * 4).fill(0), null]) expect(() => iconSide(bad)).toThrow('not a square RGBA icon')
  })
  test('RGBA and BGRA swap', () => {
    expect([...rgbaToBgra([1, 2, 3, 4, 5, 6, 7, 8])]).toEqual([3, 2, 1, 4, 7, 6, 5, 8])
  })
  test('a raw frame: width, height, then non-premultiplied RGBA', () => {
    const f = rawFrame(2, 1, Buffer.from([30, 20, 10, 255, 10, 5, 2, 128])) // BGRA; the second pixel is premultiplied at half alpha
    expect([f.readUInt32LE(0), f.readUInt32LE(4)]).toEqual([2, 1])
    expect([...f.subarray(8)]).toEqual([10, 20, 30, 255, 4, 10, 20, 128])
  })
})
