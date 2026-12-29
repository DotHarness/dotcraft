export interface Facets {
  users: string[]
  models: string[]
}

export interface UsageRow {
  /** A local day, or a local hour when the range is one day. */
  bucket: string
  user: string
  model: string
  channel: string
  purpose: string
  calls: number
  failedCalls: number
  inputTokens: number
  outputTokens: number
  cachedInputTokens: number
  cacheWriteInputTokens: number
  reasoningOutputTokens: number
  costUsd: number
  unpricedCalls: number
}

export interface ActivityRow {
  bucket: string
  user: string
  turns: number
}

export interface ModelStatsRow {
  model: string
  calls: number
  failures: number
  p50Ms: number | null
  p95Ms: number | null
  users: number
}

export interface ModelFailureRow {
  bucket: string
  model: string
  user: string
  statusCode: string
  error: string
  failures: number
}

export interface TurnRow {
  endedAt: string
  traceId: string
  turnId: string
  conversationId: string
  user: string
  host: string
  model: string
  agentType: string
  channel: string
  status: string
  durationMs: number
  inputTokens: number
  outputTokens: number
  costUsd: number | null
  toolCallCount: number
  prompt: string | null
}

export interface TurnPage {
  items: TurnRow[]
  nextBefore: string | null
}

export interface SpanRow {
  spanId: string
  parentSpanId: string
  name: string
  startedAt: string
  durationMs: number
  status: string
  attributes: Record<string, string>
  user: string
}

export interface EventRow {
  at: string
  spanId: string
  name: string
  attributes: Record<string, string>
}

export interface TurnDetail {
  traceId: string
  spans: SpanRow[]
  events: EventRow[]
}

export interface ToolStatsRow {
  tool: string
  source: string
  calls: number
  failures: number
  p50Ms: number
  p95Ms: number
  users: number
  /** Calls a member was asked to approve. */
  asked: number
  denied: number
}

export interface PluginPart {
  kind: 'skill' | 'tool' | 'hook'
  name: string
  origin: string
  uses: number
  /** Null for a skill, which loads or does not exist. */
  failures: number | null
  explicitUses: number
}

/** `plugin` is empty for skills and hooks that belong to no plugin. */
export interface PluginStats {
  plugin: string
  users: number
  lastUsedAt: string
  parts: PluginPart[]
}

export interface ContentEntry {
  at: string
  traceId: string
  name: string
  user: string
  turnId: string
  attributes: Record<string, string>
}

export const REDACTED = '[REDACTED]'

const STOPPED = new Set([
  'System.OperationCanceledException',
  'System.Threading.Tasks.TaskCanceledException',
  'tool_cancelled',
  'tool_approval_rejected',
])

/** A step someone stopped or refused also ends with an error status, but nothing went wrong. */
export function hasFailed(span: SpanRow): boolean {
  return span.status === 'Error' && !STOPPED.has(span.attributes['error.type'])
}

export class RequestError extends Error {
  constructor(readonly status: number) {
    super(`Request failed with status ${status}`)
  }
}

export type JsonRequest = <T>(path: string, signal: AbortSignal) => Promise<T>

export const requestJson: JsonRequest = async (path, signal) => {
  const response = await fetch(path, { signal, headers: { Accept: 'application/json' } })
  if (!response.ok) throw new RequestError(response.status)
  return await response.json()
}
