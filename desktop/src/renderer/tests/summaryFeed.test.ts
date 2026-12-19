import { afterEach, describe, expect, it, vi } from 'vitest'
import { disposeAutomationsCache } from '../components/conversation/summary/automationsCache'
import { createThreadConversation, releaseThreadConversation } from '../stores/conversationStore'
import { applyThreadHistoryHead, prepareThreadHistory, releaseThreadHistory } from '../stores/threadHistoryStore'
import { resetThreadTaskFeeds } from '../stores/threadTaskFeed'
import { startSummaryFeed, type SummaryState } from '../components/conversation/summary/feed'
import type { SummaryServices } from '../components/conversation/summary/summaryServices'

afterEach(() => {
  resetThreadTaskFeeds()
  disposeAutomationsCache()
  releaseThreadConversation('thread-local')
  releaseThreadHistory('thread-local')
})

function wireItem(id: string, turnId: string, createdAt: string) {
  return { id, turnId, type: 'toolCall', status: 'completed', createdAt, payload: { callId: id, toolName: 'ReadFile' } }
}

function historyPage(entries: Array<{ turnId: string; item: unknown }>) {
  const turns = new Map<string, { id: string; items: unknown[] }>()
  for (const { turnId, item } of entries) {
    if (!turns.has(turnId)) turns.set(turnId, { id: turnId, items: [] })
    turns.get(turnId)!.items.push(item)
  }
  return { data: [...turns.values()].reverse(), nextCursor: null }
}

function createHost(responses: Record<string, (params: any) => unknown>) {
  const notifications = new Map<string, (params: any) => void>()
  const services = {
    subagents: { list: () => [], onChange: () => () => undefined },
    appServer: {
      connectionKey: () => 'workspace',
      onConnectionChange: () => () => undefined,
      request: vi.fn(async (method: string, params: unknown) => responses[method]?.(params) ?? {}),
      onNotification: (method: string, listener: (params: any) => void) => {
        notifications.set(method, listener)
        return () => notifications.delete(method)
      }
    }
  } as unknown as SummaryServices
  return { services, notify: (method: string, params: unknown) => notifications.get(method)?.(params) }
}

async function settle(): Promise<void> {
  for (let index = 0; index < 12; index += 1) await Promise.resolve()
}

describe('Summary feed', () => {
  it('merges live items that arrive during history loading without duplicates', async () => {
    let releaseHistory: (value: unknown) => void = () => undefined
    const { services, notify } = createHost({
      'thread/turns/list': () => new Promise((resolve) => { releaseHistory = resolve }),
      'thread/read': () => ({ thread: { plan: null } }),
      'automation/list': () => ({ automations: [] })
    })
    let state: SummaryState | null = null
    const { stop } = startSummaryFeed(services, 'thread-1', (next) => { state = next })

    notify('item/completed', { threadId: 'thread-1', turnId: 't2', item: wireItem('b', 't2', '2026-10-01T10:05:00Z') })
    notify('item/completed', { threadId: 'thread-2', turnId: 'x', item: wireItem('z', 'x', '2026-10-01T10:05:00Z') })
    releaseHistory(historyPage([
      { turnId: 't1', item: wireItem('a', 't1', '2026-10-01T10:00:00Z') },
      { turnId: 't2', item: wireItem('b', 't2', '2026-10-01T10:05:00Z') }
    ]))
    await settle()

    expect(state!.items.map((item) => item.id)).toEqual(['a', 'b'])
    stop()
  })

  it('keeps items of different turns that share an item id', async () => {
    const { services, notify } = createHost({
      'thread/turns/list': () => historyPage([
        { turnId: 't1', item: wireItem('item_001', 't1', '2026-10-01T10:00:00Z') }
      ]),
      'thread/read': () => ({ thread: { plan: null } }),
      'automation/list': () => ({ automations: [] })
    })
    let state: SummaryState | null = null
    const { stop } = startSummaryFeed(services, 'thread-1', (next) => { state = next })
    await settle()

    notify('item/completed', { threadId: 'thread-1', turnId: 't2', item: wireItem('item_001', 't2', '2026-10-01T10:05:00Z') })

    expect(state!.items.map((item) => item.turnId)).toEqual(['t1', 't2'])
    stop()
  })

  it('counts a to-do list without a plan as progress, leaving out cancelled steps', async () => {
    const { services, notify } = createHost({ 'thread/read': () => ({ thread: { plan: null } }) })
    let state: SummaryState | null = null
    const { stop } = startSummaryFeed(services, 'thread-1', (next) => { state = next })
    await settle()

    notify('plan/updated', {
      threadId: 'thread-1',
      title: '',
      todos: [
        { id: 'a', content: 'Audit', status: 'completed' },
        { id: 'b', content: 'Migrate', status: 'in_progress' },
        { id: 'c', content: 'Rollback', status: 'cancelled' }
      ]
    })

    expect(state!.plan).toMatchObject({ title: '', done: 1, total: 2 })
    stop()
  })

  it('drops items of turns removed by a rollback when the next turn starts', async () => {
    let rolledBack = false
    const { services, notify } = createHost({
      'thread/turns/list': () => rolledBack ? {
        data: [
          { id: 't3', startedAt: '2026-10-01T10:06:00Z' },
          { id: 't1', startedAt: '2026-10-01T09:59:00Z' }
        ], nextCursor: null
      } : historyPage([
        { turnId: 't1', item: wireItem('a', 't1', '2026-10-01T10:00:00Z') },
        { turnId: 't2', item: wireItem('b', 't2', '2026-10-01T10:05:00Z') }
      ])
    })
    let state: SummaryState | null = null
    const { stop } = startSummaryFeed(services, 'thread-1', (next) => { state = next })
    await settle()

    rolledBack = true
    notify('turn/started', { turn: { id: 't3', threadId: 'thread-1' } })
    await settle()

    expect(state!.items.map((item) => item.id)).toEqual(['a'])
    stop()
  })

  it('uses handoff evidence rather than the owning turn ending to classify background terminals', async () => {
    const terminal = (sessionId: string, turnId: string, status = 'running', threadId = 'thread-1') =>
      ({ sessionId, threadId, turnId, command: `run ${sessionId}`, status, isBackground: sessionId !== 'b' })
    const { services, notify } = createHost({
      'thread/read': () => ({ thread: { plan: null, runtime: { activeTurnId: 't2' } } }),
      'terminal/list': () => ({
        terminals: [terminal('a', 't1'), terminal('b', 't2'), terminal('c', 't1', 'completed'), terminal('d', 't1', 'running', 'thread-2')]
      })
    })
    let state: SummaryState | null = null
    const { stop } = startSummaryFeed(services, 'thread-1', (next) => { state = next })
    await settle()

    expect(state!.terminals.map((entry) => entry.sessionId)).toEqual(['a'])

    notify('thread/status/changed', { threadId: 'thread-1', runtime: { running: false } })
    expect(state!.terminals.map((entry) => entry.sessionId)).toEqual(['a'])
    notify('terminal/backgrounded', { terminal: { ...terminal('b', 't2'), isBackground: true } })
    expect(state!.terminals.map((entry) => entry.sessionId)).toEqual(['a', 'b'])
    stop()
  })

  it('lists a handed-off command without waiting for the owning tool result', async () => {
    const { services, notify } = createHost({
      'thread/read': () => ({ thread: { plan: null, runtime: { activeTurnId: 't2' } } }),
      'terminal/list': () => ({
        terminals: [
          { sessionId: 'dev', threadId: 'thread-1', turnId: 't2', callId: 'call-dev', command: 'npm run dev', status: 'running' },
          { sessionId: 'build', threadId: 'thread-1', turnId: 't2', callId: 'call-build', command: 'npm run build', status: 'running' }
        ]
      })
    })
    let state: SummaryState | null = null
    const { stop } = startSummaryFeed(services, 'thread-1', (next) => { state = next })
    await settle()

    expect(state!.terminals).toEqual([])

    notify('terminal/backgrounded', { terminal: {
      sessionId: 'dev', threadId: 'thread-1', turnId: 't2', callId: 'call-dev',
      command: 'npm run dev', status: 'running', isBackground: true
    } })

    expect(state!.terminals.map((entry) => entry.sessionId)).toEqual(['dev'])
    stop()
  })

  it('lists running and paused workflow runs and follows their updates', async () => {
    const runs: Record<string, { status: string }> = { run_b: { status: 'running' } }
    const { services, notify } = createHost({
      'workflow/run/list': () => ({
        runs: [
          { runId: 'run_c', threadId: 'thread-1', name: 'done', status: 'succeeded' },
          { runId: 'run_b', threadId: 'thread-1', name: 'review', status: 'running', createdAt: '2026-10-01T10:00:00Z', startedAt: '2026-10-01T10:00:05Z' },
          { runId: 'run_a', threadId: 'thread-1', name: 'audit', status: 'paused', createdAt: '2026-10-01T09:00:00Z' }
        ]
      }),
      'workflow/run/read': ({ runId }: { runId: string }) => ({ run: { runId, threadId: 'thread-1', name: 'review', ...runs[runId] } })
    })
    let state: SummaryState | null = null
    const { stop } = startSummaryFeed(services, 'thread-1', (next) => { state = next })
    await settle()

    expect(state!.workflows).toEqual([
      { runId: 'run_a', name: 'audit', paused: true, startedAt: '2026-10-01T09:00:00Z' },
      { runId: 'run_b', name: 'review', paused: false, startedAt: '2026-10-01T10:00:05Z' }
    ])

    runs.run_b = { status: 'succeeded' }
    notify('workflow/run/updated', { threadId: 'thread-1', runId: 'run_b', reason: 'terminal' })
    await settle()
    expect(state!.workflows.map((run) => run.runId)).toEqual(['run_a'])
    stop()
  })

  it('reports ready only after every initial read settles, even when one fails', async () => {
    let releaseItems: (value: unknown) => void = () => undefined
    const { services } = createHost({
      'thread/turns/list': () => new Promise((resolve) => { releaseItems = resolve }),
      'workflow/run/list': () => Promise.reject(new Error('unsupported'))
    })
    let state: SummaryState | null = null
    const { stop } = startSummaryFeed(services, 'thread-1', (next) => { state = next })
    await settle()
    expect(state!.ready).toBe(false)

    releaseItems({ data: [], nextCursor: null })
    await settle()
    expect(state!.ready).toBe(true)
    stop()
  })

  it('follows terminal notifications without reviving a terminal that ended while the list loaded', async () => {
    let releaseList: (value: unknown) => void = () => undefined
    const { services, notify } = createHost({
      'terminal/list': () => new Promise((resolve) => { releaseList = resolve })
    })
    let state: SummaryState | null = null
    const { stop } = startSummaryFeed(services, 'thread-1', (next) => { state = next })
    const running = { sessionId: 'x', threadId: 'thread-1', turnId: 't1', callId: 'call-dev', command: 'npm run dev', status: 'running', isBackground: true, startedAt: '2026-10-01T10:00:00Z' }

    notify('terminal/completed', { terminal: { ...running, status: 'killed' } })
    releaseList({ terminals: [running] })
    await settle()
    expect(state!.terminals).toEqual([])

    notify('terminal/started', { terminal: { ...running, sessionId: 'y' } })
    notify('terminal/started', { terminal: { ...running, sessionId: 'z', threadId: 'thread-2' } })
    expect(state!.terminals).toEqual([{ sessionId: 'y', command: 'npm run dev', callId: 'call-dev', startedAt: '2026-10-01T10:00:00Z' }])

    notify('terminal/completed', { terminal: { ...running, sessionId: 'y', status: 'completed' } })
    expect(state!.terminals).toEqual([])
    stop()
  })

  it('settles a completed Exec result even while history is still loading', async () => {
    let releaseHistory!: (value: unknown) => void
    const { services, notify } = createHost({
      'thread/turns/list': () => new Promise((resolve) => { releaseHistory = resolve }),
      'terminal/list': () => ({ terminals: [{ sessionId: 'npx', threadId: 'thread-1', turnId: 't1', callId: 'exec-1', status: 'running', isBackground: true }] })
    })
    let state: SummaryState | null = null
    const { stop } = startSummaryFeed(services, 'thread-1', (next) => { state = next })
    await settle()
    expect(state!.terminals.map((entry) => entry.sessionId)).toEqual(['npx'])
    notify('item/completed', {
      threadId: 'thread-1', turnId: 't1', item: {
        id: 'result', type: 'toolResult', payload: {
          callId: 'exec-1', source: { kind: 'CoreNative' },
          presentation: { presentationId: 'core.shell', options: { operation: 'exec' } },
          structuredContent: { sessionId: 'npx', status: 'completed', exitCode: 0 }
        }
      }
    })
    expect(state!.terminals).toEqual([])
    releaseHistory({ data: [], nextCursor: null })
    await settle()
    expect(state!.terminals).toEqual([])
    stop()
  })

  it.each([
    ['foreground', 'completed'],
    ['history', 'completed'],
    ['live', 'cancelled']
  ])('settles direct Exec from its %s commandExecution %s payload without a terminal notification', async (delivery, status) => {
    let releaseHistory!: (value: unknown) => void
    const { services, notify } = createHost({
      'thread/turns/list': () => new Promise((resolve) => { releaseHistory = resolve }),
      'thread/read': () => ({ thread: { runtime: { activeTurnId: 't1' } } }),
      'terminal/list': () => ({ terminals: [{ sessionId: 'shell-session', threadId: 'thread-1', turnId: 't1', callId: 'exec-1', status: 'running', isBackground: true }] })
    })
    let state: SummaryState | null = null
    const { stop } = startSummaryFeed(services, 'thread-1', (next) => { state = next })
    await settle()
    expect(state!.terminals.map((entry) => entry.sessionId)).toEqual(['shell-session'])
    const returned = {
      threadId: 'thread-1', turnId: 't1', item: {
        id: 'result', type: 'toolResult', status: 'completed', payload: {
          callId: 'exec-1', source: { kind: 'CoreNative' },
          presentation: { presentationId: 'core.shell', options: { operation: 'exec' } },
          structuredContent: null, result: 'command output'
        }
      }
    }
    if (delivery !== 'foreground') {
      notify('item/completed', returned)
      expect(state!.terminals.map((entry) => entry.sessionId)).toEqual(['shell-session'])
    }
    const command = {
      id: 'command', type: 'commandExecution', status: 'completed', turnId: 't1',
      createdAt: '2026-01-01T00:00:00Z', completedAt: '2026-01-01T00:00:01Z',
      payload: {
        command: 'echo done', workingDirectory: '/workspace', source: 'host', status,
        aggregatedOutput: 'command output', sessionId: 'shell-session', callId: 'exec-1',
        exitCode: status === 'completed' ? 0 : null
      }
    }
    if (delivery === 'history') releaseHistory(historyPage([{ turnId: 't1', item: command }]))
    else {
      notify('item/completed', { threadId: 'thread-1', turnId: 't1', item: command })
      if (delivery === 'foreground') notify('item/completed', returned)
      expect(state!.terminals).toEqual([])
      releaseHistory({ data: [], nextCursor: null })
    }
    await settle()
    expect(state!.terminals).toEqual([])
    expect(vi.mocked(services.appServer.request).mock.calls.filter(([method]) => method === 'terminal/list')).toHaveLength(1)
    stop()
  })

  it('reconciles a missed completion when the active turn ends', async () => {
    let terminals = [{ sessionId: 'npx', threadId: 'thread-1', turnId: 't1', callId: 'exec-1', status: 'running', isBackground: true }]
    const { services, notify } = createHost({
      'thread/read': () => ({ thread: { runtime: { activeTurnId: 't1' } } }),
      'terminal/list': () => ({ terminals })
    })
    let state: SummaryState | null = null
    const { stop } = startSummaryFeed(services, 'thread-1', (next) => { state = next })
    await settle()
    terminals = []
    notify('thread/status/changed', { threadId: 'thread-1', runtime: { running: false } })
    await settle()
    expect(state!.terminals).toEqual([])
    expect(vi.mocked(services.appServer.request).mock.calls.filter(([method]) => method === 'terminal/list')).toHaveLength(2)
    stop()
  })

  it('shares a workspace automations cache across threads and applies incremental updates', async () => {
    const autoA = {
      id: 'auto-a', name: 'Nightly check', prompt: 'Check', status: 'active',
      executionMode: 'thread', targetThreadId: 'thread-1', workspaceMode: 'project',
      agentProfileId: null, approvalPolicy: 'workspaceScope', notificationPolicy: 'important',
      schedule: { kind: 'every', everyMs: 60_000 }, createdAt: '2026-12-18T00:00:00Z',
      updatedAt: '2026-12-18T00:00:00Z', nextRunAt: null, version: 1
    }
    const autoB = { ...autoA, id: 'auto-b', name: 'Weekly check', targetThreadId: 'thread-2' }
    const { services, notify } = createHost({
      'automation/list': () => ({ automations: [autoA, autoB] })
    })
    let state1: SummaryState | null = null
    let state2: SummaryState | null = null
    const feed1 = startSummaryFeed(services, 'thread-1', (next) => { state1 = next })
    await settle()
    const feed2 = startSummaryFeed(services, 'thread-2', (next) => { state2 = next })
    expect(state2!.automations.map((entry) => entry.id)).toEqual(['auto-b'])
    await settle()

    expect(state1!.automations.map((entry) => entry.id)).toEqual(['auto-a'])
    expect(vi.mocked(services.appServer.request).mock.calls.filter(([method]) => method === 'automation/list')).toHaveLength(1)

    notify('automation/updated', { automationId: 'auto-b', automation: { ...autoB, status: 'paused', version: 2 } })
    expect(state2!.automations[0].paused).toBe(true)
    expect(state1!.automations[0].paused).toBe(false)
    feed1.stop()
    feed2.stop()
  })

  it('seeds plan and items from loaded conversation state and only backfills truncated turns', async () => {
    const conversation = createThreadConversation('thread-local')
    prepareThreadHistory('thread-local')
    conversation.setState({
      plan: {
        title: 'Local plan',
        overview: '',
        content: '',
        intro: '',
        todos: [{ id: 't1', content: 'Step 1', status: 'completed' }]
      },
      turns: [{
        id: 'turn-1',
        threadId: 'thread-local',
        status: 'completed',
        startedAt: '2026-12-18T00:00:00Z',
        summary: { itemCount: 2 },
        items: [{
          id: 'item-1',
          type: 'userMessage',
          status: 'completed',
          createdAt: '2026-12-18T00:00:00Z',
          nativeInputParts: [{ type: 'fileRef', path: '/workspace/spec.md' }]
        }]
      }]
    })
    applyThreadHistoryHead('thread-local', [{ id: 'turn-1' }], null)

    const { services } = createHost({
      'thread/items/list': () => ({
        data: [{ turnId: 'turn-1', item: wireItem('item-2', 'turn-1', '2026-12-18T00:01:00Z') }],
        nextCursor: null
      })
    })
    let state: SummaryState | null = null
    const { stop } = startSummaryFeed(services, 'thread-local', (next) => { state = next })

    expect(state!.plan).toMatchObject({ title: 'Local plan', done: 1, total: 1 })
    expect(state!.items.map((item) => item.id)).toEqual(['item-1'])

    await settle()
    expect(state!.items.map((item) => item.id)).toEqual(['item-1', 'item-2'])
    const methods = vi.mocked(services.appServer.request).mock.calls.map(([method]) => method)
    expect(methods).not.toContain('thread/turns/list')
    expect(methods).not.toContain('thread/read')
    expect(methods).toContain('thread/items/list')
    stop()
  })
})
