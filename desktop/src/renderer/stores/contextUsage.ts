type ContextUsageSeverity = 'normal' | 'warning' | 'error'

export interface ContextUsage {
  tokens: number
  contextWindow: number
  autoCompactThreshold: number
  warningThreshold: number
  errorThreshold: number
  percentLeft: number
  severity: ContextUsageSeverity
  autoContextWindow?: number
}

export interface ContextUsageSnapshotInput {
  tokens: number
  contextWindow: number
  autoCompactThreshold: number
  warningThreshold: number
  errorThreshold: number
  percentLeft: number
  source?: string | null
  isEstimate?: boolean
  autoContextWindow?: number | null
}

const COMPACTION_ENDINGS = new Set(['compacted', 'compactSkipped', 'compactFailed', 'compactCancelled'])

function computeSeverity(tokens: number, snapshot: {
  warningThreshold: number
  errorThreshold: number
}): ContextUsageSeverity {
  if (snapshot.errorThreshold > 0 && tokens >= snapshot.errorThreshold) return 'error'
  if (snapshot.warningThreshold > 0 && tokens >= snapshot.warningThreshold) return 'warning'
  return 'normal'
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  if (value < 0) return 0
  if (value > 1) return 1
  return value
}

export function toContextUsage(snapshot: ContextUsageSnapshotInput): ContextUsage {
  const tokens = Math.max(0, Math.trunc(snapshot.tokens ?? 0))
  return {
    tokens,
    contextWindow: Math.max(0, Math.trunc(snapshot.contextWindow ?? 0)),
    autoCompactThreshold: Math.max(0, Math.trunc(snapshot.autoCompactThreshold ?? 0)),
    warningThreshold: Math.max(0, Math.trunc(snapshot.warningThreshold ?? 0)),
    errorThreshold: Math.max(0, Math.trunc(snapshot.errorThreshold ?? 0)),
    percentLeft: clampPercent(snapshot.percentLeft ?? 0),
    severity: computeSeverity(tokens, snapshot),
    ...(snapshot.autoContextWindow ? { autoContextWindow: Math.trunc(snapshot.autoContextWindow) } : {})
  }
}

export function applyTokensToContextUsage(
  current: ContextUsage | null,
  tokens: number | null,
  percentLeftOverride: number | null = null
): ContextUsage | null {
  if (!current || tokens === null) return current
  const nextTokens = Math.max(0, Math.trunc(tokens))
  const percentLeft = percentLeftOverride !== null
    ? clampPercent(percentLeftOverride)
    : current.contextWindow > 0
      ? clampPercent(1 - nextTokens / current.contextWindow)
      : current.percentLeft
  return {
    ...current,
    tokens: nextTokens,
    percentLeft,
    severity: computeSeverity(nextTokens, current)
  }
}

export function applyCompactedNoticeToContextUsage(
  current: ContextUsage | null,
  notice: {
    kind?: string
    tokensAfter?: number
    percentLeftAfter?: number
  }
): ContextUsage | null {
  if (notice.kind !== 'compacted') return current
  const tokens = typeof notice.tokensAfter === 'number' ? notice.tokensAfter : null
  return applyTokensToContextUsage(
    current,
    tokens,
    typeof notice.percentLeftAfter === 'number' ? notice.percentLeftAfter : null
  )
}

export function contextUsageAfterEvent(
  current: ContextUsage | null,
  method: string,
  params: Record<string, unknown>
): ContextUsage | null {
  const compaction = method === 'system/event' && COMPACTION_ENDINGS.has(String(params.kind))
  if (method !== 'item/usage/delta' && !compaction) return current
  if (params.contextUsage && typeof params.contextUsage === 'object') {
    return toContextUsage(params.contextUsage as ContextUsageSnapshotInput)
  }
  const tokens = compaction ? params.tokenCount : params.totalInputTokens
  return applyTokensToContextUsage(
    current,
    typeof tokens === 'number' ? tokens : null,
    compaction && typeof params.percentLeft === 'number' ? params.percentLeft : null
  )
}
