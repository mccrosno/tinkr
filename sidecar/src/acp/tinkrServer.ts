// Tinkr's tools for ACP agents: a very small MCP server on this machine only, started for
// one turn. Claude gets the same tools in-process (pluginTools.ts); ACP agents can only
// be handed a server's address. Only `tinkr_help` so far, which changes nothing.

export interface TinkrServer {
  /** The entry for ACP's `mcpServers`. */
  entry: { type: 'http'; name: string; url: string; headers: { name: string; value: string }[] }
  stop(): void
}

const HELP_TOOL = {
  name: 'tinkr_help',
  description:
    'How to use Tinkr, the app you are running in: the agent status dot and restarting, signing in, chats, review, ' +
    'panels, files, settings and plugins. Call it whenever the user asks how to do something in Tinkr or what ' +
    'something on screen is, instead of guessing. Without `topic` it lists the topics.',
  inputSchema: { type: 'object', properties: { topic: { type: 'string' } } },
}

export function startTinkrServer(help: (topic?: string) => Promise<{ text: string; isError: boolean }>): TinkrServer {
  // Only the agent this was started for knows it, so nothing else on the machine can call.
  const token = `Bearer ${crypto.randomUUID()}`
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0, // any free one
    async fetch(request) {
      if (request.headers.get('authorization') !== token) return new Response(null, { status: 401 })
      // No stream of server messages and no session to end.
      if (request.method !== 'POST') return new Response(null, { status: 405 })
      let m: any
      try {
        m = await request.json()
      } catch {
        return new Response(null, { status: 400 })
      }
      if (m?.id === undefined) return new Response(null, { status: 202 }) // a notification
      const reply = (body: object) => Response.json({ jsonrpc: '2.0', id: m.id, ...body })
      if (m.method === 'initialize')
        return reply({ result: { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'tinkr', version: '1' } } })
      if (m.method === 'ping') return reply({ result: {} })
      if (m.method === 'tools/list') return reply({ result: { tools: [HELP_TOOL] } })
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
    stop: () => void server.stop(true),
  }
}
