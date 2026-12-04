// Tinkr's tools for ACP agents: a very small MCP server on this machine only, started for
// one turn. Claude gets the same tools in-process (pluginTools.ts); ACP agents can only be
// handed a server's address. The definitions are the same ones, and so is the check made
// before a call runs (tinkrGate.ts): Tinkr asks the user itself, whatever the agent asked.

import { z } from 'zod'
import { browserFailure } from '../browserTools'
import type { pluginTools } from '../pluginTools'
import type { Gated } from '../tinkrGate'

export interface TinkrServer {
  /** The entry for ACP's `mcpServers`. */
  entry: { type: 'http'; name: string; url: string; headers: { name: string; value: string }[] }
  stop(): void
}

export type TinkrTool = ReturnType<typeof pluginTools>[number]

/** The check before a call; `signal` ends when the agent gives up on it. */
export type Check = (name: string, input: Record<string, unknown>, signal: AbortSignal) => Promise<Gated>

export function startTinkrServer(tools: TinkrTool[], check: Check = async (_name, input) => ({ input })): TinkrServer {
  // Only the agent this was started for knows it, so nothing else on the machine can call.
  const token = `Bearer ${crypto.randomUUID()}`
  /** Calls being answered, by their request id. */
  const running = new Map<unknown, AbortController>()
  const list = tools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: z.toJSONSchema(z.object(t.inputSchema), { io: 'input' }),
    ...(t.annotations ? { annotations: t.annotations } : {}),
  }))
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0, // any free one
    async fetch(request, serving) {
      if (request.headers.get('authorization') !== token) return new Response(null, { status: 401 })
      // No stream of server messages and no session to end.
      if (request.method !== 'POST') return new Response(null, { status: 405 })
      let m: any
      try {
        m = await request.json()
      } catch {
        return new Response(null, { status: 400 })
      }
      if (m?.id === undefined) {
        // A notification. The agent may say it gave up on a call.
        if (m?.method === 'notifications/cancelled') running.get(m.params?.requestId)?.abort()
        return new Response(null, { status: 202 })
      }
      const reply = (body: object) => Response.json({ jsonrpc: '2.0', id: m.id, ...body })
      if (m.method === 'initialize')
        return reply({ result: { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'tinkr', version: '1' } } })
      if (m.method === 'ping') return reply({ result: {} })
      if (m.method === 'tools/list') return reply({ result: { tools: list } })
      const tool = m.method === 'tools/call' ? tools.find((t) => t.name === m.params?.name) : undefined
      if (!tool) return reply({ error: { code: -32601, message: 'not offered' } })
      // The user may take a while to answer; Bun would hang up after 10 quiet seconds.
      serving.timeout(request, 0)
      const gaveUp = new AbortController()
      request.signal.addEventListener('abort', () => gaveUp.abort(), { once: true })
      running.set(m.id, gaveUp)
      try {
        const args = z.object(tool.inputSchema).safeParse(m.params.arguments ?? {})
        if (!args.success) return reply({ result: browserFailure(`Those inputs don't fit ${tool.name}: ${z.prettifyError(args.error)}`) })
        const gated = await check(tool.name, args.data as Record<string, unknown>, gaveUp.signal)
        if ('refused' in gated) return reply({ result: browserFailure(gated.refused) })
        // Stopped, or the agent gave up while the user was deciding: nothing runs.
        if ('stopped' in gated || gaveUp.signal.aborted) return reply({ result: browserFailure('Not run: the request was withdrawn.') })
        return reply({ result: await tool.handler(gated.input as never, {}) })
      } catch (e) {
        return reply({ result: browserFailure(`Tinkr couldn't do that: ${e instanceof Error ? e.message : String(e)}`) })
      } finally {
        running.delete(m.id)
      }
    },
  })
  return {
    entry: { type: 'http', name: 'tinkr', url: `http://127.0.0.1:${server.port}/mcp`, headers: [{ name: 'Authorization', value: token }] },
    stop() {
      for (const call of running.values()) call.abort()
      void server.stop(true)
    },
  }
}
