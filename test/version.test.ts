// The rules under "Versions and releases" in CLAUDE.md that can be checked offline.

import { Glob } from 'bun'
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { atLeast, TINKR_VERSION } from '../src/plugins/version'

const root = join(import.meta.dir, '..')
const read = (file: string) => readFileSync(join(root, file), 'utf8')

test('every file that holds the version agrees', () => {
  expect(JSON.parse(read('src-tauri/tauri.conf.json')).version).toBe(TINKR_VERSION)
  expect(/^version = "([^"]+)"/m.exec(read('src-tauri/Cargo.toml'))?.[1]).toBe(TINKR_VERSION)
  expect(/name = "tinkr"\r?\nversion = "([^"]+)"/.exec(read('src-tauri/Cargo.lock'))?.[1]).toBe(TINKR_VERSION)
})

test('no plugin note or example names a later version', () => {
  const named = /(?:\b(?:since|before|from) (?:Tinkr )?|"minTinkr": ")(\d+\.\d+\.\d+)/gi
  const later: string[] = []
  let seen = 0
  for (const folder of ['src/plugins', 'examples/plugins']) {
    for (const file of new Glob('**/*.{ts,js,mjs,json,md,vue}').scanSync(join(root, folder))) {
      for (const [, version] of read(join(folder, file)).matchAll(named)) {
        seen++
        if (!atLeast(TINKR_VERSION, version)) later.push(`${folder}/${file}: ${version}`)
      }
    }
  }
  expect(seen).toBeGreaterThan(0)
  expect(later).toEqual([])
})
