
export interface Filters {
  range: RangeKey
  user?: string
  model?: string
}

export type RangeKey = '24h' | '7d' | '30d' | '90d'

export const RANGES: { key: RangeKey; label: string; hours: number }[] = [
  { key: '24h', label: '24 小时', hours: 24 },
  { key: '7d', label: '7 天', hours: 24 * 7 },
  { key: '30d', label: '30 天', hours: 24 * 30 },
  { key: '90d', label: '90 天', hours: 24 * 90 },
]

export interface Facets {
  users: string[]
  models: string[]
}

export interface UsageRow {
  day: string
  user: string
  model: string
  calls: number
  failedCalls: number
  inputTokens: number
  outputTokens: number
  cachedInputTokens: number
  reasoningOutputTokens: number
  costUsd: number
  unpricedCalls: number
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
  content: number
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
}

export interface SkillStatsRow {
  skill: string
  source: string
  invocations: number
  explicitInvocations: number
  users: number
}

export interface ContentEntry {
  at: string
  traceId: string
  name: string
  user: string
  turnId: string
  attributes: Record<string, string>
}

export async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal, headers: { Accept: 'application/json' } })
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
  return (await response.json()) as T
}

// Rounding `to` up to the minute keeps the query string stable across renders.
export function filterQuery(filters: Filters, extra: Record<string, string | undefined> = {}): string {
  const hours = RANGES.find((r) => r.key === filters.range)?.hours ?? 24 * 7
  const to = new Date(Math.ceil(Date.now() / 60_000) * 60_000)
  const from = new Date(to.getTime() - hours * 3600_000)
  const params = new URLSearchParams({ from: from.toISOString(), to: to.toISOString() })
  if (filters.user) params.set('user', filters.user)
  if (filters.model) params.set('model', filters.model)
  for (const [key, value] of Object.entries(extra)) if (value) params.set(key, value)
  return params.toString()
}
