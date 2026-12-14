// Keeps shared/host.ts and electron/src/handlers.cjs from drifting apart. The compile-time half (the name list matches the type table, and `createHandlers` returns a `HostHandlers`) is
// `namesMatchTable` in shared/host.ts and `bun run typecheck`; this is the run-time half, which reads the files as text or loads them.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOST_COMMAND_NAMES } from '../shared/host'

/** The commands `createHandlers` returns: its object's keys are the only lines with a quoted `area.name` four spaces in. */
function handlerNames() {
  const source = readFileSync(join(import.meta.dir, '..', 'electron', 'src', 'handlers.cjs'), 'utf8')
  return [...source.matchAll(/^ {4}'([a-z]+\.[A-Za-z]+)':/gm)].map((m) => m[1]!)
}

describe('the host contract', () => {
  test('names are unique and written as area.name', () => {
    expect(new Set(HOST_COMMAND_NAMES).size).toBe(HOST_COMMAND_NAMES.length)
    for (const name of HOST_COMMAND_NAMES) expect(name).toMatch(/^[a-z]+\.[a-zA-Z]+$/)
  })

  test('the main process has a handler for every command, and none the contract lacks', () => {
    const names = handlerNames()
    expect(new Set(names).size).toBe(names.length) // a command defined twice would silently keep the second
    expect(names.sort()).toEqual([...HOST_COMMAND_NAMES].sort())
  })
})
