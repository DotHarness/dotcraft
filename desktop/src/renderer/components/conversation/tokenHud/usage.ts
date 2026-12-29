import type { ServerNotificationMethods } from '@dotcraft/sdk/contracts'
import { invalidateFollowedUsage, numberOrNull } from './followedUsage'
import type { SpeedComparison } from './speedTrend'
import { ThroughputMeter, type RequestTiming } from './throughput'

interface TimingReadout {
  readonly tokensPerSecond: number | null
  readonly firstTokenLatencyMs: number | null
}

interface ThreadMetrics {
  readonly workspacePath: string
  readonly threadId: string
  readonly meter: ThroughputMeter
  state: UsageState
  watchers: number
  activeTurnId: string | null
  turnId: string | null
  lastRequestSpeed: number | null
  liveCacheHitRate: number | null
  completedCacheHitRate: number | null
}

export interface UsageState extends TimingReadout {
  readonly speedComparison: SpeedComparison | null
  readonly waitingForSample: boolean
  readonly cacheHitRate: number | null
  readonly threadUsage: ThreadUsageSnapshot | null
}

export interface ThreadUsageGroup {
  readonly model: string | null
  readonly totalTokens: number
  readonly costUsd: number | null
}

export interface ThreadUsageSnapshot {
  readonly turns: number
  readonly totalTokens: number
  readonly costUsd: number | null
  readonly groups: readonly ThreadUsageGroup[]
}

const EMPTY_USAGE: UsageState = {
  tokensPerSecond: null,
  firstTokenLatencyMs: null,
  speedComparison: null,
  waitingForSample: false,
  cacheHitRate: null,
  threadUsage: null
}

const MAX_CACHED_THREADS = 100

const metricsByScope = new Map<string, ThreadMetrics>()
const listeners = new Set<() => void>()
let watchers = 0
let stopFeed = (): void => undefined

export function usageScope(workspacePath: string | null, threadId: string | null): string | null {
  return workspacePath && threadId ? JSON.stringify([workspacePath, threadId]) : null
}

export function getUsage(scope: string | null): UsageState {
  return (scope === null ? undefined : metricsByScope.get(scope)?.state) ?? EMPTY_USAGE
}

export function subscribeUsage(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function update(metrics: ThreadMetrics, patch: Partial<UsageState>): void {
  metrics.state = { ...metrics.state, ...patch }
  for (const listener of listeners) listener()
}

export function watchUsage(workspacePath: string, threadId: string, busy: boolean): () => void {
  if (watchers === 0) stopFeed = startUsageFeed()
  watchers += 1
  const metrics = selectMetrics(workspacePath, threadId)
  metrics.watchers += 1
  if (metrics.watchers === 1) {
    metrics.activeTurnId = null
    update(metrics, { speedComparison: null, waitingForSample: busy && metrics.state.tokensPerSecond === null })
    void refreshThreadUsage(metrics)
  }
  return () => {
    metrics.watchers -= 1
    watchers -= 1
    if (watchers === 0) stopFeed()
  }
}

function selectMetrics(workspacePath: string, threadId: string): ThreadMetrics {
  const scope = usageScope(workspacePath, threadId)!
  const metrics = metricsByScope.get(scope) ?? {
    workspacePath,
    threadId,
    meter: new ThroughputMeter(),
    state: EMPTY_USAGE,
    watchers: 0,
    activeTurnId: null,
    turnId: null,
    lastRequestSpeed: null,
    liveCacheHitRate: null,
    completedCacheHitRate: null
  }
  metricsByScope.delete(scope)
  metricsByScope.set(scope, metrics)
  if (metricsByScope.size > MAX_CACHED_THREADS) {
    const oldest = [...metricsByScope].find(([, candidate]) => candidate !== metrics && candidate.watchers === 0)
    if (oldest) metricsByScope.delete(oldest[0])
  }
  return metrics
}

async function refreshThreadUsage(metrics: ThreadMetrics): Promise<void> {
  try {
    const { workspacePath, threadId } = metrics
    const result = await window.api.appServer.sendRequest('usage/thread', { workspacePath, threadId })
    metrics.completedCacheHitRate = toCacheHitRate(result) ?? metrics.completedCacheHitRate
    update(metrics, {
      threadUsage: toThreadUsage(result),
      cacheHitRate: metrics.liveCacheHitRate ?? metrics.completedCacheHitRate
    })
  } catch {
    return
  }
}

function setMeterTurn(metrics: ThreadMetrics, turnId?: string | null): void {
  if (turnId == null || metrics.turnId === turnId) return
  metrics.turnId = turnId
  metrics.meter.startTurn()
}

function showThroughput(metrics: ThreadMetrics, finished = false): void {
  const tokensPerSecond = metrics.meter.tokensPerSecond()
  const speed = metrics.meter.latestRequestTokensPerSecond()
  let speedComparison = speed === null ? null : metrics.state.speedComparison
  if (speed !== null && speed !== metrics.lastRequestSpeed) {
    speedComparison = metrics.lastRequestSpeed === null ? null : { previous: metrics.lastRequestSpeed, next: speed }
    metrics.lastRequestSpeed = speed
  }
  update(metrics, {
    tokensPerSecond,
    firstTokenLatencyMs: metrics.meter.firstTokenLatencyMs(),
    speedComparison,
    ...(finished || tokensPerSecond !== null ? { waitingForSample: false } : {})
  })
}

function watched(threadId: string | undefined): ThreadMetrics[] {
  return [...metricsByScope.values()].filter((metrics) => metrics.watchers > 0 && metrics.threadId === threadId)
}

function onNotification<M extends keyof ServerNotificationMethods>(
  method: M,
  listener: (params: ServerNotificationMethods[M]['params']) => void
): () => void {
  return window.api.appServer.onNotificationRaw((notification) => {
    if (notification.method === method) listener(notification.params as ServerNotificationMethods[M]['params'])
  })
}

function startUsageFeed(): () => void {
  const finishTurn = ({ turn }: { turn: { id: string, threadId: string } }): void => {
    invalidateFollowedUsage(turn.threadId)
    for (const metrics of watched(turn.threadId)) {
      if (metrics.activeTurnId !== null && turn.id !== metrics.activeTurnId) continue
      metrics.activeTurnId = null
      setMeterTurn(metrics, turn.id)
      showThroughput(metrics, true)
      void refreshThreadUsage(metrics)
    }
  }

  const stops = [
    onNotification('turn/started', ({ turn }) => {
      for (const metrics of watched(turn.threadId)) {
        metrics.activeTurnId = turn.id
        setMeterTurn(metrics, turn.id)
        update(metrics, { waitingForSample: true })
      }
    }),
    onNotification('item/usage/delta', (params) => {
      for (const metrics of watched(params.threadId)) {
        if (metrics.activeTurnId !== null && params.turnId != null && params.turnId !== metrics.activeTurnId) continue
        setMeterTurn(metrics, params.turnId)
        metrics.meter.usage({
          llmCall: positiveNumber(params.turnLlmCalls),
          outputTokens: positiveNumber(params.outputTokens) ?? 0,
          timing: toRequestTiming(params.requestTiming)
        })
        showThroughput(metrics)
      }
    }),
    onNotification('thread/tokenUsage/updated', (params) => {
      const rate = toCacheHitRate(params.tokenUsage?.total)
      if (rate === null) return
      for (const metrics of watched(params.threadId)) {
        metrics.liveCacheHitRate = rate
        update(metrics, { cacheHitRate: rate })
      }
    }),
    onNotification('turn/completed', finishTurn),
    onNotification('turn/failed', finishTurn),
    onNotification('turn/cancelled', finishTurn)
  ]

  return () => {
    for (const stop of stops) stop()
  }
}

function positiveNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function toRequestTiming(value: unknown): RequestTiming | null {
  const timing = value as { firstOutputLatencyMs?: unknown; generationMs?: unknown } | null | undefined
  const firstOutputLatencyMs = numberOrNull(timing?.firstOutputLatencyMs)
  const generationMs = numberOrNull(timing?.generationMs)
  return firstOutputLatencyMs === null || generationMs === null ? null : { firstOutputLatencyMs, generationMs }
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

function toCacheHitRate(value: unknown): number | null {
  const usage = value as { inputTokens?: unknown; cachedInputTokens?: unknown } | null
  const inputTokens = positiveNumber(usage?.inputTokens)
  if (inputTokens === null) return null
  return Math.min(1, (numberOrNull(usage?.cachedInputTokens) ?? 0) / inputTokens)
}

function toThreadUsage(result: unknown): ThreadUsageSnapshot | null {
  const value = result as { threadId?: unknown; turns?: unknown; totalTokens?: unknown; costUsd?: unknown; groups?: unknown } | null
  if (!value || typeof value.threadId !== 'string') return null
  const groups = Array.isArray(value.groups) ? value.groups : []
  return {
    turns: numberOrNull(value.turns) ?? 0,
    totalTokens: numberOrNull(value.totalTokens) ?? 0,
    costUsd: numberOrNull(value.costUsd),
    groups: groups.map((group: Record<string, unknown>) => ({
      model: textOrNull(group?.model),
      totalTokens: numberOrNull(group?.totalTokens) ?? 0,
      costUsd: numberOrNull(group?.costUsd)
    }))
  }
}
