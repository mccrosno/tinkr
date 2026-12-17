// Which of Tinkr's tools are given to Claude in full, and which are left to tool search.

import { describe, expect, test } from 'bun:test'
import { chatTools } from '../src/chats/tools'
import { memoryTools } from '../src/memory/tools'
import { pluginTools } from '../src/pluginTools'
import { ALWAYS_LOADED_TOOLS, deferTools, isAlwaysLoaded } from '../src/toolLoading'

const ctx = { agent: 'claude', configDir: '/none', session: () => null, outside: () => false, show: () => {}, approvals: { take: () => undefined } } as any

// Everything Tinkr offers Claude: the plugin, browser, memory and chat tools.
const everything = () => [...pluginTools(async () => ({ text: '', isError: false })), ...memoryTools(ctx), ...chatTools(ctx)]

describe('tool loading', () => {
  test('only the help tools and the two memory reads are always loaded', () => {
    const loaded = deferTools(everything()).filter(isAlwaysLoaded).map((t) => t.name)
    expect(loaded.sort()).toEqual([...ALWAYS_LOADED_TOOLS].sort())
  })

  test('every always-loaded name is a real tool, so a rename cannot silently defer it', () => {
    const names = everything().map((t) => t.name)
    for (const name of ALWAYS_LOADED_TOOLS) expect(names).toContain(name)
  })

  test('the tools themselves are no longer marked, so only the list decides', () => {
    expect(everything().filter(isAlwaysLoaded)).toEqual([])
  })

  test('most tools are deferred', () => {
    const all = deferTools(everything())
    expect(all.length).toBeGreaterThan(30)
    expect(all.filter((t) => !isAlwaysLoaded(t)).length).toBe(all.length - ALWAYS_LOADED_TOOLS.length)
  })

  test('marking a tool keeps its handler, schema and annotations', () => {
    const before = memoryTools(ctx).find((t) => t.name === 'memory_read')!
    const after = deferTools([before])[0]!
    expect(after.handler).toBe(before.handler)
    expect(after.inputSchema).toBe(before.inputSchema)
    expect(after.annotations).toEqual(before.annotations)
  })
})
