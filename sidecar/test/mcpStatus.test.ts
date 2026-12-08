import { describe, expect, test } from 'bun:test'
import { MAX_ERROR, anyPending, fromInit, redactSecrets, toMcpInfo, toMcpList } from '../src/mcpStatus'

describe('taking secrets out of an MCP error', () => {
  test('credentials and query strings in URLs', () => {
    const out = redactSecrets('GET https://bob:hunter2@api.example.com/v1/sse?token=abc123&x=1 failed')
    expect(out).not.toContain('hunter2')
    expect(out).not.toContain('abc123')
    expect(out).toContain('api.example.com/v1/sse')
  })

  test('auth headers and key=value pairs named like secrets', () => {
    const out = redactSecrets('Authorization: Bearer eyAbCdEf123456 rejected; API_KEY=sk_live_1234 password: "pa55word" mode=fast')
    for (const secret of ['eyAbCdEf123456', 'sk_live_1234', 'pa55word']) expect(out).not.toContain(secret)
    expect(out).toContain('mode=fast')
  })

  test('known token shapes and long random strings', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'
    const text = `ghp_abcdefghijklmnop1234 sk-ant-api03-AAAAAAAAAAAA AKIAIOSFODNN7EXAMPLE ${jwt} ${'a1b2c3d4'.repeat(5)} ${'Zx9/'.repeat(12)}`
    const out = redactSecrets(text)
    for (const secret of ['ghp_abcdefghijklmnop1234', 'sk-ant-api03', 'AKIAIOSFODNN7EXAMPLE', jwt, 'a1b2c3d4a1b2', 'Zx9/Zx9/Zx9/']) expect(out).not.toContain(secret)
  })

  test('ordinary words are left alone', () => {
    expect(redactSecrets('spawn npx ENOENT: command not found')).toBe('spawn npx ENOENT: command not found')
  })
})

describe('a server as the app sees it', () => {
  test('no configuration, an error only when it failed, cleaned and cut', () => {
    const long = `connect ECONNREFUSED token=${'x'.repeat(20)} ${'word '.repeat(100)}`
    const info = toMcpInfo({ name: 'db', status: 'failed', error: long, scope: 'project', config: { type: 'stdio', command: 'secret-cmd' } } as never)!
    expect(Object.keys(info).sort()).toEqual(['error', 'name', 'scope', 'status'])
    expect(info.error!.length).toBeLessThanOrEqual(MAX_ERROR)
    expect(info.error).not.toContain('xxxxxxxx')
    expect(toMcpInfo({ name: 'a', status: 'needs-auth', error: 'ignored' })).toEqual({ name: 'a', status: 'needs-auth' })
  })

  test('a connected server says how many tools it has', () => {
    expect(toMcpInfo({ name: 'a', status: 'connected', tools: [{ name: 't1' }, { name: 't2' }] })).toEqual({ name: 'a', status: 'connected', tools: 2 })
  })

  test("Tinkr's own in-process servers are left out; an unknown state counts as connecting", () => {
    expect(toMcpInfo({ name: 'tinkr', status: 'connected', source: 'sdk' })).toBeNull()
    expect(toMcpInfo({ name: 'x', status: 'weird' as never })?.status).toBe('pending')
  })

  test('lists are sorted by name; a turn’s init list works the same', () => {
    expect(toMcpList([{ name: 'b', status: 'connected' }, { name: 'a', status: 'failed' }]).map((s) => s.name)).toEqual(['a', 'b'])
    const fromTurn = fromInit([{ name: 'tinkr', status: 'connected', source: 'sdk' }, { name: 'gh', status: 'pending', source: 'user' }])
    expect(fromTurn).toEqual([{ name: 'gh', status: 'pending' }])
    expect(anyPending(fromTurn)).toBe(true)
    expect(fromInit(undefined)).toEqual([])
  })
})
