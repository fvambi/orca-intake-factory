// A minimal MCP server (Streamable HTTP, stateless JSON responses) the plugin worker serves on
// localhost. Orca offers it to every agent it launches, chats and orchestration workers included,
// which plugin hooks never see; its `instructions` reach the agent's system prompt.
import { createServer } from 'node:http'

export type McpTool = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  call(args: Record<string, unknown>): Promise<string>
}

export type McpServerOptions = {
  port: number
  name: string
  version: string
  instructions: () => Promise<string>
  tools: McpTool[]
  log: (line: string) => void
}

const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05']
const MAX_BODY = 1024 * 1024

type Rpc = { jsonrpc: '2.0'; id?: string | number | null; method?: string; params?: Record<string, unknown> }

export async function handleRpc(message: Rpc, options: McpServerOptions): Promise<unknown | null> {
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: message.id ?? null, result })
  const fail = (code: number, text: string) => ({ jsonrpc: '2.0', id: message.id ?? null, error: { code, message: text } })
  // Notifications (no id) get no answer.
  if (message.id === undefined || message.id === null) return null
  switch (message.method) {
    case 'initialize': {
      const asked = String(message.params?.protocolVersion ?? '')
      return reply({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: options.name, version: options.version },
        instructions: await options.instructions()
      })
    }
    case 'ping':
      return reply({})
    case 'tools/list':
      return reply({ tools: options.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) })
    case 'tools/call': {
      const tool = options.tools.find((t) => t.name === message.params?.name)
      if (!tool) return fail(-32602, `Unknown tool: ${String(message.params?.name)}`)
      try {
        const text = await tool.call((message.params?.arguments as Record<string, unknown>) ?? {})
        return reply({ content: [{ type: 'text', text }] })
      } catch (error) {
        return reply({ content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }], isError: true })
      }
    }
    default:
      return fail(-32601, `Method not found: ${String(message.method)}`)
  }
}

export function startMcpServer(options: McpServerOptions): { close(): void } {
  const server = createServer((req, res) => {
    if (req.url?.split('?')[0] !== '/mcp') return void res.writeHead(404).end()
    if (req.method !== 'POST') return void res.writeHead(405, { Allow: 'POST' }).end()
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => {
      body += chunk
      if (body.length > MAX_BODY) req.destroy()
    })
    req.on('end', async () => {
      let parsed: Rpc | Rpc[]
      try {
        parsed = JSON.parse(body)
      } catch {
        return void res
          .writeHead(400, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }))
      }
      const batch = Array.isArray(parsed) ? parsed : [parsed]
      const answers = (await Promise.all(batch.map((m) => handleRpc(m, options)))).filter((a) => a !== null)
      if (!answers.length) return void res.writeHead(202).end()
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(Array.isArray(parsed) ? answers : answers[0]))
    })
  })
  // A worker that restarts can start before its old process lets go of the port: keep trying.
  let closed = false
  let retry: ReturnType<typeof setTimeout> | null = null
  let failures = 0
  const listen = () =>
    server.listen(options.port, '127.0.0.1', () => {
      failures = 0
      options.log(`MCP server listening on http://127.0.0.1:${options.port}/mcp`)
    })
  server.on('error', (error: Error & { code?: string }) => {
    if (failures++ % 60 === 0) options.log(`MCP server on port ${options.port} failed: ${error.message}; retrying every 5 s`)
    if (!closed && error.code === 'EADDRINUSE') retry = setTimeout(listen, 5000)
  })
  listen()
  return {
    close: () => {
      closed = true
      if (retry) clearTimeout(retry)
      server.close()
    }
  }
}
