import { describe, expect, it } from 'vitest'
import { applyContext, contextUsageOf, systemEventUpdate, usageDeltaUpdate, type ContextUsage } from './contextUsage'

const seeded: ContextUsage = { tokens: 100_000, contextWindow: 400_000, percentLeft: 0.75 }

describe('context usage', () => {
  it('reads a snapshot', () => {
    const usage = contextUsageOf({ tokens: 510_000, contextWindow: 830_000, percentLeft: 0.38, autoCompactThreshold: 700_000 })
    expect(usage).toEqual({ tokens: 510_000, contextWindow: 830_000, percentLeft: 0.38 })
    expect(contextUsageOf(null)).toBeNull()
  })

  it('replaces the usage from a delta snapshot and otherwise moves seeded usage by the input tokens', () => {
    const snapshot = usageDeltaUpdate({ threadId: 't', contextUsage: { tokens: 200_000, contextWindow: 400_000, percentLeft: 0.5 } })
    expect(applyContext(null, snapshot!)).toEqual({ tokens: 200_000, contextWindow: 400_000, percentLeft: 0.5 })

    const tokens = usageDeltaUpdate({ threadId: 't', inputTokens: 5, totalInputTokens: 300_000 })
    expect(applyContext(seeded, tokens!)).toEqual({ tokens: 300_000, contextWindow: 400_000, percentLeft: 0.25 })
    expect(applyContext(null, tokens!)).toBeNull()
    expect(usageDeltaUpdate({ threadId: 't', inputTokens: 5 })).toBeNull()
  })

  it('follows terminal compaction events and ignores the compacting start', () => {
    expect(systemEventUpdate({ kind: 'compacting', tokenCount: 1, contextUsage: { tokens: 1, contextWindow: 10 } })).toBeNull()
    expect(systemEventUpdate({ kind: 'compactWarning', tokenCount: 1 })).toBeNull()
    const compacted = systemEventUpdate({ kind: 'compacted', contextUsage: { tokens: 40_000, contextWindow: 400_000, percentLeft: 0.9 } })
    expect(applyContext(seeded, compacted!)).toEqual({ tokens: 40_000, contextWindow: 400_000, percentLeft: 0.9 })
    const failed = systemEventUpdate({ kind: 'compactFailed', tokenCount: 380_000, percentLeft: 0.04 })
    expect(applyContext(seeded, failed!)).toEqual({ tokens: 380_000, contextWindow: 400_000, percentLeft: 0.04 })
  })
})
