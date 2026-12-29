import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getUsage, usageScope, watchUsage, type UsageState } from './usage'

const WORKSPACE = '/workspace/example'
const request = vi.fn()
let threadNumber = 0
const listeners = new Set<(notification: { method: string, params: any }) => void>()
const receive = (method: string, params: any): void => listeners.forEach((listener) => listener({ method, params }))

beforeEach(() => {
  vi.useFakeTimers()
  request.mockReset().mockResolvedValue({ inputTokens: 0, cachedInputTokens: 0 })
  vi.stubGlobal('window', {
    api: {
      appServer: {
        sendRequest: request,
        onNotificationRaw: (listener: (notification: { method: string, params: any }) => void) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        }
      }
    }
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const newThread = (): string => `thread-${++threadNumber}`
const usageOf = (threadId: string, workspacePath = WORKSPACE): UsageState => getUsage(usageScope(workspacePath, threadId))
const turnEvent = (event: string, threadId: string, id: string): void => {
  receive(event, { turn: { id, threadId } })
}
const sample = (threadId: string, turnId: string, outputTokens: number, latency?: number, llmCall = 1): void => {
  receive('item/usage/delta', {
    threadId, turnId, turnLlmCalls: llmCall, outputTokens,
    requestTiming: latency === undefined ? null : { firstOutputLatencyMs: latency, generationMs: 1_000 }
  })
}
const tokenUsage = (threadId: string, inputTokens: number, cachedInputTokens: number): void => {
  receive('thread/tokenUsage/updated', { threadId, tokenUsage: { total: { inputTokens, cachedInputTokens } } })
}

describe('Token HUD usage', () => {
  it('keeps thread breakdown totals separate from live cache usage and throughput', async () => {
    const thread = newThread()
    request.mockResolvedValue({
      threadId: thread, turns: 2, totalTokens: 9_000, inputTokens: 8_000, cachedInputTokens: 6_000, groups: []
    })
    const stop = watchUsage(WORKSPACE, thread, false)
    await vi.advanceTimersByTimeAsync(0)
    expect(request).toHaveBeenCalledWith('usage/thread', { workspacePath: WORKSPACE, threadId: thread })
    expect(usageOf(thread).threadUsage?.totalTokens).toBe(9_000)
    expect(usageOf(thread).cacheHitRate).toBeCloseTo(0.75)

    turnEvent('turn/started', thread, 'turn-1')
    sample(thread, 'turn-1', 20)
    expect(usageOf(thread)).toMatchObject({ tokensPerSecond: null, waitingForSample: true })
    sample(thread, 'turn-1', 30, 1_000, 2)
    sample(thread, 'turn-1', 50, 3_000, 3)
    expect(usageOf(thread)).toMatchObject({ tokensPerSecond: 40, firstTokenLatencyMs: 2_000, waitingForSample: false })

    tokenUsage(thread, 10_000, 9_000)
    expect(usageOf(thread).threadUsage?.totalTokens).toBe(9_000)
    expect(usageOf(thread).cacheHitRate).toBeCloseTo(0.9)

    request.mockResolvedValue({
      threadId: thread, turns: 3, totalTokens: 15_000, inputTokens: 12_000, cachedInputTokens: 6_000,
      groups: [{ model: 'atlas-4', turns: 3, totalTokens: 15_000, costUsd: 0.42 }]
    })
    turnEvent('turn/completed', thread, 'turn-1')
    await vi.advanceTimersByTimeAsync(0)
    expect(usageOf(thread).threadUsage?.groups[0].totalTokens).toBe(15_000)
    expect(usageOf(thread).cacheHitRate).toBeCloseTo(0.9)
    expect(request).toHaveBeenCalledTimes(2)
    stop()
  })

  it('reports each thread shown side by side on its own', async () => {
    const main = newThread()
    const side = newThread()
    request.mockImplementation(async (_method: string, params: { threadId: string }) => ({
      threadId: params.threadId, turns: 1, totalTokens: params.threadId === main ? 900 : 100, groups: []
    }))
    const stopMain = watchUsage(WORKSPACE, main, true)
    const stopSide = watchUsage('/workspace/other', side, true)
    await vi.advanceTimersByTimeAsync(0)

    turnEvent('turn/started', main, 'turn-main')
    turnEvent('turn/started', side, 'turn-side')
    sample(main, 'turn-main', 66, 3_300)
    sample(side, 'turn-side', 24, 800)
    tokenUsage(main, 100, 87)
    tokenUsage(side, 100, 40)

    expect(usageOf(main)).toMatchObject({ tokensPerSecond: 66, firstTokenLatencyMs: 3_300, cacheHitRate: 0.87 })
    expect(usageOf(main).threadUsage?.totalTokens).toBe(900)
    expect(usageOf(side, '/workspace/other')).toMatchObject({ tokensPerSecond: 24, firstTokenLatencyMs: 800, cacheHitRate: 0.4 })
    expect(usageOf(side, '/workspace/other').threadUsage?.totalTokens).toBe(100)
    stopMain()
    stopSide()
  })

  it('restores a reopened thread and compares speed within the same workspace thread', async () => {
    const first = newThread()
    const second = newThread()
    let stop = watchUsage(WORKSPACE, first, false)
    const select = (threadId: string, busy = false, workspacePath = WORKSPACE): void => {
      stop()
      stop = watchUsage(workspacePath, threadId, busy)
    }
    turnEvent('turn/started', first, 'turn-1')
    sample(first, 'turn-1', 30, 1_000)
    tokenUsage(first, 100, 90)

    request.mockResolvedValueOnce({ threadId: second, inputTokens: 100, cachedInputTokens: 0 })
    select(second, true)
    expect(usageOf(second)).toMatchObject({
      tokensPerSecond: null, firstTokenLatencyMs: null, cacheHitRate: null, waitingForSample: true
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(usageOf(second).cacheHitRate).toBe(0)

    select(first, true)
    expect(usageOf(first)).toMatchObject({
      tokensPerSecond: 30, firstTokenLatencyMs: 1_000, cacheHitRate: 0.9, speedComparison: null
    })
    turnEvent('turn/completed', first, 'turn-1')
    turnEvent('turn/started', first, 'turn-2')
    sample(first, 'turn-2', 40, 1_500)
    expect(usageOf(first)).toMatchObject({ tokensPerSecond: 40, speedComparison: { previous: 30, next: 40 } })

    select(first, false, '/workspace/other')
    expect(usageOf(first, '/workspace/other')).toMatchObject({
      tokensPerSecond: null, firstTokenLatencyMs: null, cacheHitRate: null, speedComparison: null
    })

    request.mockResolvedValueOnce({ threadId: first, inputTokens: 100, cachedInputTokens: 50 })
    select(first)
    await vi.advanceTimersByTimeAsync(0)
    expect(usageOf(first)).toMatchObject({
      tokensPerSecond: 40, firstTokenLatencyMs: 1_500, cacheHitRate: 0.9, speedComparison: null
    })

    turnEvent('turn/started', first, 'turn-3')
    sample(first, 'turn-3', 120)
    expect(usageOf(first)).toMatchObject({ tokensPerSecond: null, firstTokenLatencyMs: null })
    turnEvent('turn/completed', first, 'turn-3')
    turnEvent('turn/started', first, 'turn-4')
    sample(first, 'turn-4', 25, 800)
    expect(usageOf(first).speedComparison).toEqual({ previous: 40, next: 25 })

    turnEvent('turn/started', first, 'turn-5')
    expect(usageOf(first).tokensPerSecond).toBe(25)
    turnEvent('turn/failed', first, 'turn-5')
    expect(usageOf(first)).toMatchObject({ tokensPerSecond: null, firstTokenLatencyMs: null, waitingForSample: false })
    stop()
  })
})
