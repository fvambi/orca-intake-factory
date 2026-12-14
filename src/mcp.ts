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
  /** Told each time the server's hold on the port changes. */
  onState?: (state: ServerState) => void
}

/** `shared`: another Intake Factory (another Orca) holds the port. `blocked`: some other program does. */
export type ServerState = { kind: 'starting' } | { kind: 'listening' } | { kind: 'shared'; pid: number | null } | { kind: 'blocked' }

export type RequestHead = { method?: string; url?: string; headers: Record<string, string | string[] | undefined> }

const header = (head: RequestHead, name: string): string | undefined => {
  const value = head.headers[name]
  return Array.isArray(value) ? value[0] : value
}

/**
 * The status to refuse a request with, or null to serve it. The server writes files, so it only
 * talks to local programs: a browser page would send an Origin (CSRF) or a foreign Host (DNS rebinding).
 */
export function refusal(head: RequestHead, port: number): 403 | 404 | 405 | 415 | null {
  if (header(head, 'origin') !== undefined) return 403
  const host = header(head, 'host')
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return 403
  const path = head.url?.split('?')[0]
  if (path === '/health') return head.method === 'GET' ? null : 405
  if (path !== '/mcp') return 404
  if (head.method !== 'POST') return 405
  const type = header(head, 'content-type')?.split(';')[0].trim().toLowerCase()
  return type === 'application/json' ? null : 415
}

export type Health = { name: string; version: string; pid: number }

/** What holds the port, judged from its `/health` answer (null when it gave none). */
export function holderOf(health: unknown, name: string): ServerState {
  const h = health as Partial<Health> | null
  if (h && typeof h === 'object' && h.name === name) return { kind: 'shared', pid: typeof h.pid === 'number' ? h.pid : null }
  return { kind: 'blocked' }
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

const RETRY_MS = 5000

async function probe(port: number): Promise<unknown> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) })
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}

export function startMcpServer(options: McpServerOptions): { close(): void } {
  const health: Health = { name: options.name, version: options.version, pid: process.pid }
  const server = createServer((req, res) => {
    const refused = refusal(req, options.port)
    if (refused) return void res.writeHead(refused, refused === 405 ? { Allow: req.url?.startsWith('/health') ? 'GET' : 'POST' } : {}).end()
    if (req.method === 'GET') return void res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(health))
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
  // The port is fixed by the manifest. While another process holds it (another Orca's worker, or
  // this worker's previous process during a restart) keep retrying, so this one takes over when it exits.
  let closed = false
  let retry: ReturnType<typeof setTimeout> | null = null
  let state: ServerState = { kind: 'starting' }
  const report = (next: ServerState, line: string) => {
    if (JSON.stringify(next) === JSON.stringify(state)) return
    state = next
    options.log(line)
    options.onState?.(next)
  }
  const listen = () =>
    server.listen(options.port, '127.0.0.1', () =>
      report({ kind: 'listening' }, `MCP server listening on http://127.0.0.1:${options.port}/mcp`)
    )
  server.on('error', async (error: Error & { code?: string }) => {
    if (closed) return
    if (error.code !== 'EADDRINUSE') {
      options.log(`MCP server on port ${options.port} failed: ${error.message}`)
      return
    }
    const holder = holderOf(await probe(options.port), options.name)
    report(
      holder,
      holder.kind === 'shared'
        ? `sharing the MCP server of pid ${holder.pid ?? 'unknown'} on port ${options.port}; retrying every 5 s to take over when it exits`
        : `port ${options.port} is taken by another program; MCP tools are off until it is free (retrying every 5 s)`
    )
    if (!closed) retry = setTimeout(listen, RETRY_MS)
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
