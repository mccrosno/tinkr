import { describe, expect, test } from 'bun:test'
import { Login, findUrl, logOut, parseStatus, readDetails, type CliProcess, type Spawn } from '../src/account'

/** A pretend `claude`: writes `chunks`, then exits with `code`, or waits to be killed. */
function fake(chunks: string[], code: number | null = 0) {
  const calls: string[][] = []
  const written: string[] = []
  const spawn: Spawn = (_path, args): CliProcess => {
    calls.push(args)
    let end: (code: number) => void = () => {}
    const exited = new Promise<number>((resolve) => (end = resolve))
    if (code !== null) end(code)
    return {
      output: (async function* () {
        yield* chunks
        await exited
      })(),
      write: (text) => written.push(text),
      exited,
      kill: () => end(143),
    }
  }
  return { spawn, calls, written }
}

describe('account status', () => {
  test('reads who is signed in', () => {
    const output = JSON.stringify({ loggedIn: true, email: 'a@example.com', orgName: 'Org', subscriptionType: 'pro', loginExpiresAt: '2026-12-25T10:00:00Z' })
    expect(parseStatus(output, false)).toEqual({ loggedIn: true, email: 'a@example.com', organization: 'Org', plan: 'pro', expiresAt: '2026-12-25T10:00:00Z', apiKeyInEnv: false })
  })

  test('reads the answer even when the command exits with an error', async () => {
    const { spawn } = fake(['{"loggedIn": false}'], 1)
    expect(await readDetails('claude', spawn, { ANTHROPIC_API_KEY: 'x' })).toMatchObject({ loggedIn: false, apiKeyInEnv: true })
  })

  test('says so when there is no answer to read', () => {
    expect(() => parseStatus('unknown command', false)).toThrow("didn't say who is signed in")
  })

  test('a failed logout is an error', async () => {
    await expect(logOut('claude', fake(['no network'], 1).spawn)).rejects.toThrow('no network')
  })
})

describe('signing in', () => {
  test('finds the link only once all of it has arrived, without color codes', () => {
    expect(findUrl('Visit https://example.com/auth?co')).toBeNull()
    expect(findUrl('Visit \x1b[36mhttps://example.com/auth?code=1\x1b[0m\n')).toBe('https://example.com/auth?code=1')
  })

  test('passes the link on and the email in', async () => {
    const { spawn, calls } = fake(['Visit https://example.com/', 'x\n'])
    const urls: string[] = []
    await new Login(spawn).start('l1', 'claude', 'a@example.com', (u) => urls.push(u))
    expect(urls).toEqual(['https://example.com/x'])
    expect(calls).toEqual([['auth', 'login', '--claudeai', '--email', 'a@example.com']])
  })

  test('an email that looks like an option is left out', async () => {
    const { spawn, calls } = fake([])
    await new Login(spawn).start('l1', 'claude', '--console', () => {})
    expect(calls[0]).toEqual(['auth', 'login', '--claudeai'])
  })

  test('takes a pasted code, allows one sign-in at a time, and can be cancelled', async () => {
    const { spawn, written } = fake([], null)
    const login = new Login(spawn)
    const first = login.start('l1', 'claude', undefined, () => {})
    await expect(login.start('l2', 'claude', undefined, () => {})).rejects.toThrow('already waiting')
    login.code('l1', ' abc ')
    expect(written).toEqual(['abc\n'])
    login.cancel('other')
    login.cancel('l1')
    await expect(first).rejects.toThrow('cancelled')
  })
})
