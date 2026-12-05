// Accounts and usage of the other agents, with pretend programs, and which slash
// commands may reach an agent.

import { describe, expect, test } from 'bun:test'
import { AGENT_COMMANDS } from '../../shared/agents'
import { logOutAgent, readAgentAccount, readAgentUsage, resetAgentLimits, type AccountDeps } from '../src/acp/account'
import type { Env } from '../src/acp/agents'
import type { Transport } from '../src/acp/connection'
import { promptText, startAcpTurn } from '../src/acp/turn'

const env: Env = { platform: 'win32', home: '/home', which: (c) => `/bin/${c}`, exists: () => true }

/** A program that answers each request with `answers[method]`. */
function server(answers: Record<string, unknown>, asked: string[], sent: unknown[] = []): Transport {
  const out: string[] = []
  let wake = () => {}
  let done = false
  return {
    write(line) {
      const m = JSON.parse(line)
      asked.push(m.method)
      sent.push(m.params)
      if (m.id !== undefined) out.push(JSON.stringify({ id: m.id, result: answers[m.method] ?? {} }) + '\n')
      wake()
    },
    output: (async function* () {
      while (!done) {
        while (out.length) yield out.shift()!
        await new Promise<void>((resolve) => (wake = resolve))
      }
    })(),
    kill: () => ((done = true), wake()),
  }
}

function deps(answers: Record<string, unknown> = {}, printed = '', code = 0) {
  const asked: string[] = []
  const ran: string[][] = []
  const sent: unknown[] = []
  const value: AccountDeps = {
    env,
    connect: () => server(answers, asked, sent),
    run: (command) => {
      ran.push(command)
      return {
        output: (async function* () {
          yield printed
        })(),
        write: () => {},
        exited: Promise.resolve(code),
        kill: () => {},
      }
    },
  }
  return { value, asked, ran, sent }
}

const grokSignedIn = { initialize: { authMethods: [{ id: 'cached_token' }] }, authenticate: { _meta: { subscription_tier: 'Free' } } }

describe('who is signed in', () => {
  test('codex', async () => {
    const { value } = deps({ 'account/read': { account: { type: 'chatgpt', email: 'a@b.c', planType: 'plus' } } })
    expect(await readAgentAccount('codex', value)).toEqual({ loggedIn: true, email: 'a@b.c', plan: 'ChatGPT Plus' })
    expect(await readAgentAccount('codex', deps({ 'account/read': { account: null } }).value)).toEqual({ loggedIn: false })
  })

  test('grok, and signed out without asking it to sign in', async () => {
    const signedIn = deps({ ...grokSignedIn, '_x.ai/auth/info': { email: 'a@b.c' } })
    expect(await readAgentAccount('grok', signedIn.value)).toEqual({ loggedIn: true, email: 'a@b.c', plan: 'Grok Free' })
    const out = deps({ initialize: { authMethods: [{ id: 'grok.com' }] } })
    expect(await readAgentAccount('grok', out.value)).toEqual({ loggedIn: false })
    expect(out.asked).toEqual(['initialize'])
  })

  test('gemini can only say it answered', async () => {
    expect(await readAgentAccount('gemini', deps({}, '{"status":"SUCCESS"}').value)).toEqual({ loggedIn: true })
    expect(await readAgentAccount('gemini', deps({}, 'Please sign in', 1).value)).toEqual({ loggedIn: null, note: 'Please sign in' })
  })

  test('opencode lists its providers', async () => {
    const { value, ran } = deps({}, '[{"name":"OpenCode","connections":[{"label":"Personal"}]}]')
    expect(await readAgentAccount('opencode', value)).toEqual({ loggedIn: true, providers: ['OpenCode: Personal'] })
    expect(ran[0]!.slice(1)).toEqual(['auth', 'list', '--format', 'json'])
  })
})

describe('usage', () => {
  test('codex windows', async () => {
    const { value } = deps({ 'account/rateLimits/read': { rateLimits: { planType: 'plus', primary: { usedPercent: 5, windowDurationMins: 300, resetsAt: 0 }, secondary: { usedPercent: 1, windowDurationMins: 10080 } } } })
    expect((await readAgentUsage('codex', value)).limits).toEqual([
      { label: '5 hours', used: 5, resetsAt: '1970-01-01T00:00:00.000Z', windowMinutes: 300 },
      { label: 'Week', used: 1, resetsAt: null, windowMinutes: 10080 },
    ])
  })

  test('codex credits and free resets', async () => {
    const credit = (status: string, expiresAt: number | null) => ({ id: 'c', resetType: 'codexRateLimits', status, grantedAt: 0, expiresAt, title: null, description: null })
    const { value } = deps({
      'account/rateLimits/read': {
        rateLimits: { credits: { hasCredits: true, unlimited: false, balance: '12.50' } },
        rateLimitResetCredits: { availableCount: 3, credits: [credit('available', 60), { ...credit('available', null), title: 'Gift' }, credit('redeemed', 60)] },
      },
    })
    const usage = await readAgentUsage('codex', value)
    expect(usage.credits).toEqual({ unlimited: false, balance: '12.50' })
    expect(usage.resets).toEqual({ available: 3, items: [{ expiresAt: '1970-01-01T00:01:00.000Z' }, { title: 'Gift', expiresAt: null }] })
  })

  test('codex saying nothing about them shows nothing', async () => {
    for (const answer of [{ rateLimits: {} }, { rateLimits: { credits: { hasCredits: false, unlimited: false, balance: null } }, rateLimitResetCredits: null }]) {
      const usage = await readAgentUsage('codex', deps({ 'account/rateLimits/read': answer }).value)
      expect('credits' in usage).toBe(false)
      expect('resets' in usage).toBe(false)
    }
    // A count with no details.
    const counted = deps({ 'account/rateLimits/read': { rateLimitResetCredits: { availableCount: '1', credits: null } } })
    expect((await readAgentUsage('codex', counted.value)).resets).toEqual({ available: 1, items: [] })
  })

  test('grok without a percentage says so', async () => {
    const { value } = deps({ ...grokSignedIn, '_x.ai/billing': { config: { currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', end: '2026-12-08' } } } })
    const usage = await readAgentUsage('grok', value)
    expect(usage.limits).toEqual([{ label: 'Week', used: null, resetsAt: '2026-12-08' }])
    expect(usage.notes).toHaveLength(1)
  })

  test('gemini turns what is left into what is used', async () => {
    const printed = JSON.stringify({ status: 'SUCCESS', command: { data: { groups: [{ name: 'Gemini Models', buckets: [{ window: 'weekly', remaining_fraction: 0.75, reset_time: 'x' }] }] } } })
    expect((await readAgentUsage('gemini', deps({}, printed).value)).limits).toEqual([{ label: 'Gemini Models, week', used: 25, resetsAt: 'x' }])
  })
})

describe('using a free limit reset', () => {
  const consume = 'account/rateLimitResetCredit/consume'

  test('asks codex with the attempt\'s key, and passes on how it went', async () => {
    for (const outcome of ['reset', 'nothingToReset', 'noCredit', 'alreadyRedeemed'] as const) {
      const { value, asked, sent } = deps({ [consume]: { outcome } })
      expect(await resetAgentLimits('codex', 'key-1', value)).toBe(outcome)
      expect(asked.filter((m) => m === consume)).toHaveLength(1)
      expect(sent[asked.indexOf(consume)]).toEqual({ idempotencyKey: 'key-1' })
    }
  })

  test('an answer it does not know is not a success', async () => {
    await expect(resetAgentLimits('codex', 'k', deps({ [consume]: { outcome: 'maybe' } }).value)).rejects.toThrow("didn't say")
  })

  test('nothing is asked without a key, or of another agent', async () => {
    const none = deps()
    await expect(resetAgentLimits('codex', '', none.value)).rejects.toThrow('key')
    for (const id of ['gemini', 'grok', 'opencode'] as const) await expect(resetAgentLimits(id, 'k', none.value)).rejects.toThrow('no limit reset')
    expect(none.asked).toEqual([])
    expect(none.ran).toEqual([])
  })
})

describe('logging out', () => {
  test('runs the agent\'s own command', async () => {
    for (const id of ['codex', 'grok'] as const) {
      const { value, ran } = deps()
      await logOutAgent(id, value)
      expect(ran.map((c) => c.at(-1))).toEqual(['logout'])
    }
    const gemini = deps({ initialize: { agentCapabilities: { auth: { logout: {} } } } })
    await logOutAgent('gemini', gemini.value)
    expect(gemini.asked).toEqual(['initialize', 'logout'])
  })

  test('says why when it fails, and leaves opencode to the terminal', async () => {
    expect(logOutAgent('grok', deps({}, 'no such thing', 1).value)).rejects.toThrow('no such thing')
    const opencode = deps()
    expect(logOutAgent('opencode', opencode.value)).rejects.toThrow('terminal')
    expect(opencode.ran).toEqual([])
  })
})

describe('slash commands reaching an agent', () => {
  const grok = AGENT_COMMANDS.grok.map((c) => c.name)

  test('a listed command goes as typed, without the instructions ahead of it', () => {
    expect(promptText('/compact', grok, 'Instructions.')).toBe('/compact')
  })

  test('anything else starting with a slash is not a command', () => {
    for (const text of ['/always-approve on', '  /always-approve', '/logout', '/mcp add x', '/compact-everything']) {
      expect(promptText(text, grok).startsWith('/')).toBe(false)
      expect(promptText(text, grok)).toContain(text)
      expect(promptText(text, grok, 'Instructions.').startsWith('Instructions.')).toBe(true)
    }
  })

  test("a command that stands for a request is sent as the request", () => {
    const prompts = { review: 'Review the changes.' }
    expect(promptText('/review', [], undefined, prompts)).toBe('Review the changes.')
    expect(promptText('/review only sum.js', [], 'Instructions.', prompts)).toBe(['Instructions.', '', 'Review the changes. only sum.js'].join(String.fromCharCode(10)))
    expect(promptText('/reviews', [], undefined, prompts)).toContain('not a command')
    expect(promptText('/constructor', [], undefined, prompts)).toContain('not a command')
  })

  test('a command with no answer says so', async () => {
    let reply = ''
    const transport = server({ 'session/new': { sessionId: 's' } }, [])
    await startAcpTurn({ turnId: 't', sessionId: null, cwd: '.', text: '/compact', commands: grok }, transport, (e) => {
      if (e.type === 'textDelta') reply += e.text
    }).done
    expect(reply).toContain('accepted /compact')
  })

  test('paths and ordinary text are left alone', () => {
    expect(promptText('/etc/hosts is wrong', grok)).toBe('/etc/hosts is wrong')
    expect(promptText('hello', grok)).toBe('hello')
  })

  test('none of the listed commands loosens permissions or changes accounts', () => {
    const all = Object.values(AGENT_COMMANDS).flat().map((c) => c.name)
    for (const name of all) expect(name).not.toMatch(/approve|permission|yolo|auto|login|logout|mcp|plugin|mode|plan/)
  })
})
