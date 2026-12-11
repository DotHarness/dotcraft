import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import {
  OWNED_CHANNEL_MCP_SERVER,
  OWNED_CHANNEL_NO_REPLY_TOOL,
  OWNED_CHANNEL_REPLY_TOOL
} from '../../shared/ownedThreads'
import type { AdditionalMcpServerConfig } from '../repl/nodeReplMcpBindings'

export interface OwnedChannelReplyInvocation {
  threadId: string
  turnId?: string
  callId?: string
  text: string
}

export interface OwnedChannelReplyOutcome {
  messageId: string
}

export interface OwnedChannelMcpServerOptions {
  onReply: (invocation: OwnedChannelReplyInvocation) => OwnedChannelReplyOutcome | Promise<OwnedChannelReplyOutcome>
}

interface CallContextMeta {
  threadId?: string
  turnId?: string
  callId?: string
  isSubagent?: boolean
}

interface ActiveMcpSession {
  server: Server
  transport: StreamableHTTPServerTransport
}

const MAX_BODY_BYTES = 2 * 1024 * 1024

const REPLY_TOOL_DEFINITION = {
  name: OWNED_CHANNEL_REPLY_TOOL,
  description: 'Send a Markdown message to the person. Text outside this tool is not shown to them.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      text: {
        type: 'string',
        description: 'Markdown message for the person.'
      }
    },
    required: ['text'],
    additionalProperties: false
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    openWorldHint: false
  }
}

const NO_REPLY_NEEDED_TOOL_DEFINITION = {
  name: OWNED_CHANNEL_NO_REPLY_TOOL,
  description: 'Call when a check-in or chat report has nothing new to tell the person.',
  inputSchema: {
    type: 'object' as const,
    properties: {},
    additionalProperties: false
  },
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    openWorldHint: false
  }
}

export class OwnedChannelMcpServer {
  private httpServer: HttpServer | null = null
  private listeningPromise: Promise<AdditionalMcpServerConfig> | null = null
  private config: AdditionalMcpServerConfig | null = null
  private token: string | null = null
  private routePath: string | null = null
  private readonly sessions = new Map<string, ActiveMcpSession>()
  private disposed = false

  constructor(private readonly options: OwnedChannelMcpServerOptions) {}

  getServerConfig(): AdditionalMcpServerConfig | undefined {
    return this.disposed || !this.config ? undefined : this.config
  }

  getRevision(): string {
    return this.disposed || !this.config ? '' : this.config.url
  }

  ensureStarted(): Promise<AdditionalMcpServerConfig> {
    if (this.disposed) return Promise.reject(new Error('Owned channel MCP server has been disposed.'))
    if (this.config) return Promise.resolve(this.config)
    if (this.listeningPromise) return this.listeningPromise

    this.listeningPromise = new Promise<AdditionalMcpServerConfig>((resolve, reject) => {
      const token = randomBytes(24).toString('hex')
      const routeId = randomBytes(12).toString('hex')
      const routePath = `/mcp/${routeId}`
      const server = createServer((req, res) => {
        void this.handleHttpRequest(req, res)
      })
      server.once('error', (error) => {
        this.listeningPromise = null
        reject(error)
      })
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        if (!address || typeof address === 'string') {
          this.listeningPromise = null
          server.close()
          reject(new Error('Failed to bind owned channel MCP server port.'))
          return
        }
        this.httpServer = server
        this.token = token
        this.routePath = routePath
        this.config = {
          name: OWNED_CHANNEL_MCP_SERVER,
          enabled: true,
          transport: 'streamableHttp',
          url: `http://127.0.0.1:${address.port}${routePath}`,
          headers: { Authorization: `Bearer ${token}` }
        }
        resolve(this.config)
      })
    })
    return this.listeningPromise
  }

  async dispose(): Promise<void> {
    this.disposed = true
    this.config = null
    this.token = null
    this.routePath = null
    this.listeningPromise = null
    for (const [sessionId, session] of [...this.sessions]) {
      this.sessions.delete(sessionId)
      void session.transport.close().catch(() => {})
    }
    const server = this.httpServer
    this.httpServer = null
    if (!server) return
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
    })
  }

  private async handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const urlPath = (req.url ?? '').split('?', 1)[0]
    if (this.disposed || !this.routePath || !this.token || urlPath !== this.routePath) {
      res.writeHead(404).end('Not Found')
      return
    }
    if (!verifyBearerToken(req.headers.authorization, this.token)) {
      res.writeHead(401).end('Unauthorized')
      return
    }

    const sessionIdHeader = req.headers['mcp-session-id']
    const sessionId = typeof sessionIdHeader === 'string' && sessionIdHeader.trim() ? sessionIdHeader.trim() : undefined
    if (sessionId) {
      const existing = this.sessions.get(sessionId)
      if (!existing) {
        res.writeHead(404).end('Session not found')
        return
      }
      try {
        await existing.transport.handleRequest(req, res)
      } catch (error) {
        if (!res.headersSent) res.writeHead(500).end(error instanceof Error ? error.message : 'Internal error')
      }
      return
    }

    if (req.method !== 'POST') {
      res.writeHead(400).end('Missing mcp-session-id header')
      return
    }

    let parsedBody: unknown
    try {
      parsedBody = await readJsonBody(req)
    } catch (error) {
      res.writeHead(400).end(error instanceof Error ? error.message : 'Invalid JSON body')
      return
    }
    if (!isInitializeBody(parsedBody)) {
      res.writeHead(400).end('Initialization request required')
      return
    }

    const server = this.createMcpServer()
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (initializedSessionId) => {
        this.sessions.set(initializedSessionId, { server, transport })
      }
    })
    transport.onclose = () => {
      if (transport.sessionId) this.sessions.delete(transport.sessionId)
    }

    try {
      await server.connect(transport)
      await transport.handleRequest(req, res, parsedBody)
    } catch (error) {
      if (transport.sessionId) this.sessions.delete(transport.sessionId)
      if (!res.headersSent) res.writeHead(500).end(error instanceof Error ? error.message : 'Internal error')
    }
  }

  private createMcpServer(): Server {
    const server = new Server(
      { name: 'dotcraft-conductor-channel', version: '1.0.0' },
      { capabilities: { tools: {} } }
    )

    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [REPLY_TOOL_DEFINITION, NO_REPLY_NEEDED_TOOL_DEFINITION]
    }))

    server.setRequestHandler(CallToolRequestSchema, async (request, extra): Promise<CallToolResult> => {
      const meta = readRequestMeta(request.params, extra)
      const callContext = readCallContext(meta)
      const args = isRecord(request.params.arguments) ? request.params.arguments : {}

      if (callContext.isSubagent) {
        return jsonToolResult({ error: 'Channel reply tools are only available to the top-level conductor thread.' }, true)
      }

      if (request.params.name === OWNED_CHANNEL_NO_REPLY_TOOL) {
        return jsonToolResult({ ok: true })
      }

      if (request.params.name !== OWNED_CHANNEL_REPLY_TOOL) {
        return jsonToolResult({ error: `Unknown tool: ${request.params.name}` }, true)
      }

      if (!callContext.threadId) {
        return jsonToolResult({ error: 'Missing thread context for channel reply.' }, true)
      }

      const rawText = typeof args.text === 'string' ? args.text : ''
      if (!rawText.trim()) {
        return jsonToolResult({ error: 'text must be a non-empty string.' }, true)
      }

      try {
        const outcome = await this.options.onReply({
          threadId: callContext.threadId,
          turnId: callContext.turnId,
          callId: callContext.callId,
          text: rawText
        })
        return jsonToolResult({ messageId: outcome.messageId, delivered: true })
      } catch (error) {
        return jsonToolResult({ error: error instanceof Error ? error.message : String(error) }, true)
      }
    })

    return server
  }
}

function jsonToolResult(payload: Record<string, unknown>, isError = false): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload) }],
    ...(isError ? { isError: true } : {})
  }
}

function verifyBearerToken(authorization: string | undefined, expectedToken: string): boolean {
  if (!authorization || !authorization.startsWith('Bearer ')) return false
  const supplied = Buffer.from(authorization.slice('Bearer '.length))
  const expected = Buffer.from(expectedToken)
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    req.on('data', (chunk: Buffer) => {
      total += chunk.length
      if (total > MAX_BODY_BYTES) {
        req.destroy()
        reject(new Error('Request body too large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve(text ? JSON.parse(text) : undefined)
      } catch {
        reject(new Error('Invalid JSON body'))
      }
    })
    req.on('error', reject)
  })
}

function isInitializeBody(body: unknown): boolean {
  if (Array.isArray(body)) return body.some((entry) => isRecord(entry) && entry.method === 'initialize')
  return isRecord(body) && body.method === 'initialize'
}

function readRequestMeta(
  params: Record<string, unknown>,
  extra: { _meta?: Record<string, unknown> }
): Record<string, unknown> {
  const fromParams = isRecord(params._meta) ? params._meta : undefined
  const fromExtra = isRecord(extra._meta) ? extra._meta : undefined
  return { ...(fromExtra ?? {}), ...(fromParams ?? {}) }
}

function readCallContext(meta: Record<string, unknown>): CallContextMeta {
  const raw = meta['dotcraft/callContext']
  if (!isRecord(raw)) return {}
  return {
    threadId: nonEmptyString(raw.threadId),
    turnId: nonEmptyString(raw.turnId),
    callId: nonEmptyString(raw.callId),
    isSubagent: raw.isSubagent === true
  }
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
