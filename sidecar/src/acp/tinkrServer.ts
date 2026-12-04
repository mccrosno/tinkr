// Tinkr's tools for ACP agents: a very small MCP server on this machine only, started for
// one turn. Claude gets the same tools in-process (pluginTools.ts); ACP agents can only
// be handed a server's address. `tinkr_help`, which changes nothing, and the browser
// tools, which ask the user themselves (browserTools.ts) whatever the agent asked.

import { BROWSER_TOOL_LIST, BROWSER_TOOL_NAMES, browserFailure, type BrowserToolName } from '../browserTools'

export interface TinkrServer {
  /** The entry for ACP's `mcpServers`. */
  entry: { type: 'http'; name: string; url: string; headers: { name: string; value: string }[] }
  stop(): void
}

/** Make a browser call. `signal` ends when the agent gives up on it. */
export type BrowserCall = (name: BrowserToolName, input: Record<string, unknown>, signal: AbortSignal) => Promise<object>

const HELP_TOOL = {
  name: 'tinkr_help',
  description:
    'How to use Tinkr, the app you are running in: the agent status dot and restarting, signing in, chats, review, ' +
    'panels, files, settings and plugins. Call it whenever the user asks how to do something in Tinkr or what ' +
    'something on screen is, instead of guessing. Without `topic` it lists the topics.',
  inputSchema: { type: 'object', properties: { topic: { type: 'string' } } },
}

export function startTinkrServer(help: (topic?: string) => Promise<{ text: string; isError: boolean }>, browser?: BrowserCall): TinkrServer {
  // Only the agent this was started for knows it, so nothing else on the machine can call.
  const token = `Bearer ${crypto.randomUUID()}`
  /** Browser calls being answered, by their request id. */
  const running = new Map<unknown, AbortController>()
  const tools = [HELP_TOOL, ...(browser ? BROWSER_TOOL_LIST : [])]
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
      if (m.method === 'tools/list') return reply({ result: { tools } })
      const name = BROWSER_TOOL_NAMES.find((n) => n === m.params?.name)
      if (browser && m.method === 'tools/call' && name) {
        // The user may take a while to answer; Bun would hang up after 10 quiet seconds.
        serving.timeout(request, 0)
        const gaveUp = new AbortController()
        request.signal.addEventListener('abort', () => gaveUp.abort(), { once: true })
        running.set(m.id, gaveUp)
        const args = m.params.arguments && typeof m.params.arguments === 'object' ? m.params.arguments : {}
        try {
          return reply({ result: await browser(name, args, gaveUp.signal) })
        } catch (e) {
          return reply({ result: browserFailure(`Tinkr couldn't do that: ${e instanceof Error ? e.message : String(e)}`) })
        } finally {
          running.delete(m.id)
        }
      }
      if (m.method === 'tools/call' && m.params?.name === HELP_TOOL.name) {
        const topic = m.params.arguments?.topic
        const report = await help(typeof topic === 'string' ? topic : undefined)
        return reply({ result: { content: [{ type: 'text', text: report.text }], isError: report.isError } })
      }
      return reply({ error: { code: -32601, message: 'not offered' } })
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
