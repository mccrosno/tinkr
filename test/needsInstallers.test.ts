// Which pull requests build installers (.github/workflows/build.yml).

import { describe, expect, test } from 'bun:test'
import { needsInstallers } from '../scripts/ci/needsInstallers'

const change = (path: string, ...lines: string[]) =>
  [`diff --git a/${path} b/${path}`, 'index 111..222 100644', `--- a/${path}`, `+++ b/${path}`, '@@ -1 +1 @@', ...lines].join('\n') + '\n'

describe('installers for a pull request', () => {
  test('not for the interface, the sidecar’s code, tests or docs', () => {
    const diff = ['src/App.vue', 'sidecar/src/agent.ts', 'test/chat.test.ts', 'README.md', 'shared/protocol.ts'].map((p) => change(p, '+x')).join('')
    expect(needsInstallers(diff)).toBe(false)
    expect(needsInstallers('')).toBe(false)
  })

  test('for the Rust side, dependencies and the build’s configuration', () => {
    for (const path of ['src-tauri/src/lib.rs', 'src-tauri/tauri.release.conf.json', 'bun.lock', 'sidecar/package.json', 'vite.config.ts', '.github/workflows/build.yml']) {
      expect(needsInstallers(change(path, '+x'))).toBe(true)
    }
  })

  test('not for a version raise alone', () => {
    const diff =
      change('package.json', '-  "version": "1.4.1",', '+  "version": "1.4.2",') +
      change('src-tauri/tauri.conf.json', '-  "version": "1.4.1",', '+  "version": "1.4.2",') +
      change('src-tauri/Cargo.toml', '-version = "1.4.1"', '+version = "1.4.2"') +
      change('src-tauri/Cargo.lock', '-version = "1.4.1"\r', '+version = "1.4.2"\r')
    expect(needsInstallers(diff)).toBe(false)
  })

  test('for anything else in a file that holds the version', () => {
    expect(needsInstallers(change('package.json', '-  "version": "1.4.1",', '+  "version": "1.4.2",', '+    "vue": "^3.6.0",'))).toBe(true)
    expect(needsInstallers(change('src-tauri/Cargo.lock', '-version = "1.0.0"', '+version = "1.0.1"', '-checksum = "a"', '+checksum = "b"'))).toBe(true)
  })

  test('for a changed binary file, and when a header can’t be read', () => {
    expect(needsInstallers('diff --git a/src-tauri/icons/icon.ico b/src-tauri/icons/icon.ico\nBinary files differ\n')).toBe(true)
    expect(needsInstallers('diff --git "a/odd name" "b/odd name"\n')).toBe(true)
  })
})
