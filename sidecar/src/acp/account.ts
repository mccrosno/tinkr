// The Account page and `/usage` for the agents besides Claude. Everything is asked of the
// agent's own program, over its own commands or protocol; Tinkr never reads a credential
// file. What each one offers differs a lot (SPEC.md "Accounts and usage"):
//
//   Codex     `codex app-server` (account and rate limits), `codex logout`
//   Grok      its ACP extensions `x.ai/auth/info` and `x.ai/billing`, `grok logout`
//   Gemini    `agy usage --json`, ACP's `logout`; it doesn't say who is signed in
//   OpenCode  `opencode auth list` and `opencode stats`; it has providers, not one account

import { tmpdir } from 'node:os'
import { RESET_OUTCOMES, type AgentAccount, type AgentUsage, type ResetOutcome } from '../../../shared/protocol'
import { spawnCli, type CliProcess } from '../account'
import { ACP_AGENTS, npmFile, spawnAgent, type AcpAgentId, type Env } from './agents'
import { Connection, type Transport } from './connection'

/** How an account question reaches the outside world (tests fake both). */
export interface AccountDeps {
  env: Env
  /** A program spoken to in JSON lines. */
  connect: (command: string[], cwd: string, env: Record<string, string>) => Transport
  /** A program run to its end. */
  run: (command: string[]) => CliProcess
}

export const accountDeps = (env: Env, connect = spawnAgent): AccountDeps => ({
  env,
  connect,
  run: ([path, ...args]) => spawnCli(path!, args),
})

const TIMEOUT_MS = 30_000

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const capital = (v: string) => v.charAt(0).toUpperCase() + v.slice(1)

function within<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("The agent didn't answer in time.")), TIMEOUT_MS)))
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

/** A program's whole output, and how it ended. */
async function output(deps: AccountDeps, command: string[]) {
  const proc = deps.run(command)
  const timer = setTimeout(() => proc.kill(), TIMEOUT_MS)
  try {
    let text = ''
    for await (const chunk of proc.output) text += chunk
    return { text, code: await proc.exited }
  } finally {
    clearTimeout(timer)
  }
}

/** The JSON in a program's output, which may have warnings around it. */
function json(text: string, open: '{' | '['): any {
  const close = open === '{' ? '}' : ']'
  try {
    return JSON.parse(text.slice(text.indexOf(open), text.lastIndexOf(close) + 1))
  } catch {
    throw new Error(text.trim().slice(0, 300) || 'The agent said nothing.')
  }
}

/** Start a program, ask it things, and stop it whatever happens. */
async function talk<T>(deps: AccountDeps, command: string[], env: Record<string, string>, work: (c: Connection) => Promise<T>): Promise<T> {
  const connection = new Connection(deps.connect(command, tmpdir(), env), {
    notification: () => {},
    request: async (method) => {
      throw new Error(`Tinkr doesn't offer ${method}`)
    },
  })
  try {
    return await within(work(connection))
  } finally {
    connection.close()
  }
}

/** The installed program, or an error saying it isn't. */
function installed(id: AcpAgentId, env: Env): string[] {
  const command = ACP_AGENTS[id].command(env)
  if (!command) throw new Error(`${ACP_AGENTS[id].label} isn't installed.`)
  return command
}

/** Codex's own program (the ACP server is a separate package). */
function codexCli(env: Env): string[] {
  const script = npmFile(env, 'codex', '@openai/codex/bin/codex.js')
  const node = env.which('node')
  if (!script || !node) throw new Error("The Codex CLI isn't installed.")
  return [node, script]
}

function codexServer<T>(deps: AccountDeps, work: (c: Connection) => Promise<T>) {
  return talk(deps, [...codexCli(deps.env), 'app-server'], {}, async (c) => {
    await c.request('initialize', { clientInfo: { name: 'tinkr', title: 'Tinkr', version: '1' } })
    c.notify('initialized', {})
    return work(c)
  })
}

const ACP_HELLO = { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } } }

/** Grok signed in with its saved login, for its extension methods; null if signed out. */
function grok<T>(deps: AccountDeps, work: (c: Connection, tier: string | undefined) => Promise<T>) {
  const [binary] = installed('grok', deps.env)
  return talk(deps, [binary!, 'agent', 'stdio'], { ...ACP_AGENTS.grok.apart }, async (c) => {
    const init = await c.request('initialize', ACP_HELLO)
    if (!init?.authMethods?.some((m: any) => m.id === 'cached_token')) return null
    const auth = await c.request('authenticate', { methodId: 'cached_token', _meta: { headless: true } })
    return work(c, str(auth?._meta?.subscription_tier))
  })
}

async function geminiUsage(deps: AccountDeps) {
  const [binary] = installed('gemini', deps.env)
  const { text, code } = await output(deps, [binary!, 'usage', '--json'])
  const data = json(text, '{')
  if (code !== 0 || data.status !== 'SUCCESS') throw new Error(str(data.error) ?? (text.trim().slice(0, 300) || 'agy usage failed'))
  return data
}

export async function readAgentAccount(id: AcpAgentId, deps: AccountDeps): Promise<AgentAccount> {
  switch (id) {
    case 'codex': {
      const { account } = await codexServer(deps, (c) => c.request('account/read', { refreshToken: false }))
      if (!account) return { loggedIn: false }
      if (account.type !== 'chatgpt') return { loggedIn: true, plan: 'API key' }
      return { loggedIn: true, email: str(account.email), plan: account.planType ? `ChatGPT ${capital(String(account.planType))}` : 'ChatGPT' }
    }
    case 'grok': {
      const found = await grok(deps, async (c, tier) => ({ info: await c.request('_x.ai/auth/info', {}), tier }))
      if (!found) return { loggedIn: false }
      return { loggedIn: true, email: str(found.info?.email), plan: found.tier ? `Grok ${found.tier}` : undefined }
    }
    case 'gemini':
      // The only question it answers is about quota, which needs a sign-in.
      try {
        await geminiUsage(deps)
        return { loggedIn: true }
      } catch (e) {
        installed('gemini', deps.env)
        return { loggedIn: null, note: e instanceof Error ? e.message : String(e) }
      }
    case 'opencode': {
      const [binary] = installed('opencode', deps.env)
      const { text } = await output(deps, [binary!, 'auth', 'list', '--format', 'json'])
      const providers = (json(text, '[') as any[]).flatMap((p) =>
        (p?.connections ?? []).map((c: any) => [str(p.name) ?? str(p.id) ?? 'Provider', str(c?.label)].filter(Boolean).join(': ')),
      )
      return { loggedIn: providers.length > 0, providers }
    }
  }
}

/** "5 hours", "Week": what a window of so many minutes is called. */
function windowName(minutes: number | null) {
  if (minutes === null) return 'Limit'
  if (minutes === 10_080) return 'Week'
  if (minutes % 1440 === 0) return `${minutes / 1440} days`
  return minutes % 60 === 0 ? `${minutes / 60} hours` : `${minutes} minutes`
}

const seconds = (v: unknown) => (num(v) === null ? null : new Date((v as number) * 1000).toISOString())

/** Codex's bought credits and free resets, from the same answer as its limits. */
function codexExtras(answer: any): Pick<AgentUsage, 'credits' | 'resets'> {
  const credits = answer?.rateLimits?.credits
  const balance = str(credits?.balance) ?? null
  const resets = answer?.rateLimitResetCredits
  // A 64-bit count: it may arrive as text.
  const available = Number(resets?.availableCount ?? NaN)
  return {
    // An account with no credits at all says nothing worth showing.
    ...(credits?.unlimited || credits?.hasCredits || balance !== null ? { credits: { unlimited: credits.unlimited === true, balance } } : {}),
    ...(Number.isInteger(available) && available >= 0
      ? {
          resets: {
            available,
            items: (Array.isArray(resets.credits) ? resets.credits : [])
              .filter((c: any) => c?.status === 'available')
              .map((c: any) => ({ ...(str(c.title) ? { title: c.title as string } : {}), expiresAt: seconds(c.expiresAt) })),
          },
        }
      : {}),
  }
}

export async function readAgentUsage(id: AcpAgentId, deps: AccountDeps): Promise<AgentUsage> {
  switch (id) {
    case 'codex': {
      const answer = await codexServer(deps, (c) => c.request('account/rateLimits/read', undefined))
      const limits = answer?.rateLimits ?? {}
      return {
        plan: limits.planType ? `ChatGPT ${capital(String(limits.planType))}` : undefined,
        limits: [limits.primary, limits.secondary]
          .filter(Boolean)
          .map((w: any) => {
            const minutes = num(w.windowDurationMins)
            return { label: windowName(minutes), used: num(w.usedPercent), resetsAt: seconds(w.resetsAt), ...(minutes === null ? {} : { windowMinutes: minutes }) }
          }),
        notes: [],
        ...codexExtras(answer),
      }
    }
    case 'grok': {
      const found = await grok(deps, async (c, tier) => ({ bill: await c.request('_x.ai/billing', {}), tier }))
      if (!found) throw new Error('Grok is not signed in.')
      const config = found.bill?.config ?? {}
      const used = num(config.creditUsagePercent)
      const period = String(config.currentPeriod?.type ?? '').endsWith('WEEKLY') ? 'Week' : 'Current period'
      const tier = str(found.bill?.subscription_tier) ?? found.tier
      return {
        plan: tier ? `Grok ${tier}` : undefined,
        limits: [{ label: period, used, resetsAt: str(config.currentPeriod?.end) ?? str(config.billingPeriodEnd) ?? null }],
        notes: used === null ? ["Grok didn't say how much of it has been used."] : [],
      }
    }
    case 'gemini': {
      const data = await geminiUsage(deps)
      const limits = (data.command?.data?.groups ?? []).flatMap((group: any) =>
        (group?.buckets ?? []).map((b: any) => {
          const left = num(b?.remaining_fraction)
          return {
            label: [str(group.name), str(b?.window) === 'weekly' ? 'week' : str(b?.window)].filter(Boolean).join(', '),
            used: left === null ? null : (1 - left) * 100,
            resetsAt: str(b?.reset_time) ?? null,
          }
        }),
      )
      return { limits, notes: limits.length ? [] : ['Antigravity reported no limits.'] }
    }
    case 'opencode': {
      const [binary] = installed('opencode', deps.env)
      const { text } = await output(deps, [binary!, 'stats', '--days', '30', '--json', '--cost'])
      const data = json(text, '{')
      const count = (v: unknown) => (num(v) ?? 0).toLocaleString('en-US')
      return {
        limits: [],
        notes: [
          `Last 30 days on this computer: ${count(data.prompts)} prompts, ${count(data.tokens?.input)} tokens in, ${count(data.tokens?.output)} out, $${(num(data.cost) ?? 0).toFixed(2)}.`,
          'OpenCode has no plan limit of its own; each provider sets its own.',
        ],
      }
    }
  }
}

/**
 * Use one of the account's free limit resets. Only Codex offers its program a way to; the
 * backend picks which one. With the same `key` again it answers `alreadyRedeemed` instead
 * of using another.
 */
export async function resetAgentLimits(id: AcpAgentId, key: string, deps: AccountDeps): Promise<ResetOutcome> {
  if (id !== 'codex') throw new Error(`${ACP_AGENTS[id].label} has no limit reset Tinkr can use.`)
  if (typeof key !== 'string' || !key) throw new Error('The reset has no key.')
  const answer = await codexServer(deps, (c) => c.request('account/rateLimitResetCredit/consume', { idempotencyKey: key }))
  const outcome = RESET_OUTCOMES.find((o) => o === answer?.outcome)
  if (!outcome) throw new Error("Codex didn't say whether the reset was used.")
  return outcome
}

/**
 * Sign the agent out, everywhere it's used on this computer. OpenCode isn't here: it asks
 * which provider, so the user runs its command in a terminal.
 */
export async function logOutAgent(id: AcpAgentId, deps: AccountDeps): Promise<void> {
  if (id === 'opencode') throw new Error('Run "opencode auth logout" in a terminal: it asks which provider.')
  if (id === 'gemini') {
    await talk(deps, installed('gemini', deps.env), {}, async (c) => {
      const init = await c.request('initialize', ACP_HELLO)
      if (!init?.agentCapabilities?.auth?.logout) throw new Error("This version of Antigravity can't log out from here.")
      await c.request('logout', {})
    })
    return
  }
  const command = id === 'codex' ? [...codexCli(deps.env), 'logout'] : [installed('grok', deps.env)[0]!, 'logout']
  const { text, code } = await output(deps, command)
  if (code !== 0) throw new Error(text.trim().slice(0, 300) || `logging out failed (exit code ${code})`)
}
