// The models an ACP agent offers, and OpenCode's use of a model server on this computer
// (or the user's network).

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EffortLevel, ModelOption } from '../../../shared/protocol'
import type { AcpAgent, Env } from './agents'
import { Connection, type Transport } from './connection'
import type { ConfigOption } from './turn'

const EFFORTS: EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max']

/** A session's options as the app's model list. "default" leaves the agent's choice alone. */
export function toModels(options: ConfigOption[]): ModelOption[] {
  const model = options.find((o) => o.category === 'model')
  if (!model?.options?.length) return []
  const thought = options.find((o) => o.category === 'thought_level')
  const efforts = EFFORTS.filter((e) => thought?.options?.some((o) => o.value === e))
  const current = model.options.find((o) => o.value === model.currentValue)
  return [
    { value: 'default', resolvedModel: model.currentValue, displayName: 'Default', description: current?.name ?? model.currentValue ?? '', efforts },
    ...model.options.map((o) => ({ value: o.value, resolvedModel: o.value, displayName: o.name ?? o.value, description: o.value, efforts })),
  ]
}

/** The ids a server with OpenAI's API offers (Ollama, LM Studio, llama.cpp...). */
export async function localModelIds(server: string, timeoutMs = 3000): Promise<string[]> {
  if (!/^https?:\/\//i.test(server)) throw new Error('The local model server must be an http or https address.')
  const response = await fetch(`${server.replace(/\/+$/, '')}/models`, { signal: AbortSignal.timeout(timeoutMs) })
  if (!response.ok) throw new Error(`the server answered ${response.status}`)
  const body = (await response.json()) as { data?: { id?: unknown }[] }
  return (body.data ?? []).flatMap((m) => (typeof m.id === 'string' && m.id ? [m.id] : []))
}

/**
 * OpenCode's settings with the local server added as the provider "local". The permission
 * settings that make it ask (`askFirst`) are kept: only a provider is added.
 */
export function withLocalProvider(env: Record<string, string>, server: string, ids: string[]): Record<string, string> {
  const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? '{}')
  config.provider = {
    local: {
      npm: '@ai-sdk/openai-compatible',
      name: 'Local',
      options: { baseURL: server.replace(/\/+$/, '') },
      models: Object.fromEntries(ids.map((id) => [id, { name: `${id} (local)` }])),
    },
  }
  return { ...env, OPENCODE_CONFIG_CONTENT: JSON.stringify(config) }
}

/** What an agent's process is started with: its own settings, plus a local server for OpenCode. */
export async function agentEnv(agent: AcpAgent, localServer?: string): Promise<Record<string, string>> {
  const env = { ...agent.askFirst, ...agent.apart }
  if (agent.id !== 'opencode' || !localServer) return env
  // A server that is off isn't an error here: only picking one of its models needs it.
  const ids = await localModelIds(localServer).catch(() => [])
  return ids.length ? withLocalProvider(env, localServer, ids) : env
}

/**
 * Ask an agent which models it has. ACP only says inside a session, so one is started in
 * an empty folder and dropped without a message.
 */
export async function readModels(
  agent: AcpAgent,
  env: Env,
  spawn: (command: string[], cwd: string, env?: Record<string, string>) => Transport,
  localServer?: string,
): Promise<ModelOption[]> {
  const command = agent.command(env)
  if (!command) return []
  agent.prepare?.(env)
  const cwd = await mkdtemp(join(tmpdir(), 'tinkr-models-'))
  const connection = new Connection(spawn(command, cwd, await agentEnv(agent, localServer)), {
    notification: () => {},
    request: async () => {
      throw new Error('nothing is offered while listing models')
    },
  })
  const timeout = setTimeout(() => connection.close(), 30_000)
  try {
    await connection.request('initialize', { protocolVersion: 1, clientCapabilities: {} })
    const session = await connection.request('session/new', { cwd, mcpServers: [] })
    return toModels(session?.configOptions ?? [])
  } finally {
    clearTimeout(timeout)
    connection.close()
    // The agent may still be letting go of the folder.
    void rm(cwd, { recursive: true, force: true }).catch(() => {})
  }
}
