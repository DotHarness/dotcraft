import type { JsonValue } from '@dotcraft/sdk/contracts'
import { describe, expect, it } from 'vitest'
import { applyEvent, emptyHistory, historyFromTurns, prependTurns, replaceTurnItems, restoreEchoes, withItemDetails, type ChatHistory } from './history'
import { buildTranscript as layout } from './transcript'

// The trusted source and presentation the server declares on first-party tools.
const CORE_PRESENTATIONS: Record<string, { presentationId: string; options?: { operation: string } }> = {
  ReadFile: { presentationId: 'core.read-file', options: { operation: 'read' } },
  EditFile: { presentationId: 'core.file-write', options: { operation: 'edit' } },
  CreatePlan: { presentationId: 'core.create-plan' },
}

function core(toolName: string) {
  return { toolName, source: { kind: 'CoreNative', sourceId: 'core-native' }, presentation: CORE_PRESENTATIONS[toolName] }
}

const buildTranscript = (history: ChatHistory) => layout(history).filter((entry) => entry.kind !== 'activity')

const item = (id: string, type: string, payload: { [key: string]: JsonValue }, extra: Record<string, unknown> = {}) => ({
  id,
  turnId: 't1',
  type,
  status: 'completed',
  payload,
  createdAt: '2026-10-03T08:00:00Z',
  completedAt: '2026-10-03T08:00:01Z',
  partial: false,
  ...extra,
})

const turn = (id: string, status: string) => ({ id, status, threadId: 'thread', startedAt: '2026-10-03T08:00:00Z' })

function apply(history: ChatHistory, ...events: Parameters<typeof applyEvent>[1][]): ChatHistory {
  return events.reduce(applyEvent, history)
}

describe('history catch-up', () => {
  it.each(['completed', 'failed', 'cancelled'])('applies a full %s turn snapshot in server order after summary restoration', (status) => {
    const input = item('a', 'userMessage', { text: 'go', clientUserMessageId: 'c1' })
    const reply = item('m', 'agentMessage', { text: 'Done', phase: 'final' })
    const call = item('c', 'toolCall', { ...core('ReadFile'), callId: 'c', arguments: { path: 'a.ts' } })
    const result = item('r', 'toolResult', { callId: 'c', result: 'ok' })
    const later = item('later', 'userMessage', { text: 'next' }, { turnId: 't2' })
    const pages = historyFromTurns([
      { turn: { ...turn('t1', 'running'), itemsView: 'summary', itemCount: 4 }, items: [input, reply] },
      { turn: turn('t2', 'running'), items: [later] },
    ], 'older')
    pages.turns[0].itemsCursor = 'remaining'
    pages.turns[0].loadedItemIds = ['a']
    pages.echoes = [{ clientId: 'c1', text: 'go', added: false }, { clientId: 'c2', text: 'queued', added: true }]
    const next = applyEvent(pages, { kind: 'turn', turn: { ...turn('t1', status), items: [input, call, result, reply] } })

    expect(next.items.map((entry) => entry.id)).toEqual(['a', 'c', 'r', 'm', 'later'])
    expect(next.turns[0]).toMatchObject({ status })
    expect(next.turns[0].summary).toBeUndefined()
    expect(next.turns[0].itemsCursor).toBeUndefined()
    expect(next.turns[0].loadedItemIds).toBeUndefined()
    expect(next.turns[1]).toBe(pages.turns[1])
    expect(next.echoes).toEqual([pages.echoes[1]])
    expect(next.olderCursor).toBe('older')
    if (status === 'completed') expect(layout(next)).toContainEqual(expect.objectContaining({ kind: 'assistant', id: 't1/m', text: 'Done' }))
  })

  it('replays buffered live events onto the reloaded pages without duplicates', () => {
    const pages = historyFromTurns([{ turn: turn('t1', 'running'), items: [item('a', 'userMessage', { text: 'go' })] }], null)
    const next = apply(
      pages,
      { kind: 'item', item: item('a', 'userMessage', { text: 'go' }) },
      { kind: 'item', item: item('m', 'agentMessage', { text: '' }, { status: 'started', completedAt: null }) },
      { kind: 'delta', itemId: 'm', turnId: 't1', itemType: 'agentMessage', delta: 'Hello ' },
      { kind: 'delta', itemId: 'm', turnId: 't1', itemType: 'agentMessage', delta: 'there' },
      { kind: 'item', item: item('m', 'agentMessage', { text: 'Hello there' }) },
      { kind: 'delta', itemId: 'm', turnId: 't1', itemType: 'agentMessage', delta: 'late' },
    )
    expect(buildTranscript(next)).toMatchObject([
      { kind: 'user', id: 't1/a', text: 'go', added: false },
      { kind: 'assistant', id: 't1/m', text: 'Hello there', streaming: false },
      { kind: 'thinking' },
    ])
  })

  it('continues snapshot text with only post-boundary deltas and waits for a final Item for an unknown stream', () => {
    const pages = historyFromTurns(
      [{ turn: turn('t1', 'running'), items: [item('m', 'agentMessage', { text: 'Partial' }, { status: 'started', completedAt: null })] }],
      null,
    )
    const continued = apply(pages, { kind: 'delta', itemId: 'm', turnId: 't1', itemType: 'agentMessage', delta: ' continuation' })
    expect(buildTranscript(continued)).toMatchObject([
      { kind: 'assistant', id: 't1/m', text: 'Partial continuation', streaming: true },
      { kind: 'thinking' },
    ])

    const missed = apply(emptyHistory(), { kind: 'delta', itemId: 'n', turnId: 't1', itemType: 'agentMessage', delta: 'middle of a sentence' })
    expect(buildTranscript(missed)).toMatchObject([{ kind: 'thinking' }])
    const done = apply(missed, { kind: 'item', item: item('n', 'agentMessage', { text: 'The start of the middle of a sentence' }) })
    expect(buildTranscript(done)).toMatchObject([{ kind: 'assistant', id: 't1/n', text: 'The start of the middle of a sentence', streaming: false }])
  })

  it('drops an optimistic echo once the server acknowledges its message, live or in reloaded pages', () => {
    const echoed: ChatHistory = { ...emptyHistory(), echoes: [{ clientId: 'c1', text: 'also run lint', added: true }] }
    const acknowledged = apply(echoed, {
      kind: 'item',
      item: item('u2', 'userMessage', { text: 'also run lint', deliveryMode: 'guidance', clientUserMessageId: 'c1' }),
    })
    expect(buildTranscript(acknowledged)).toMatchObject([{ kind: 'user', id: 't1/u2', text: 'also run lint', added: true }])

    const pages = historyFromTurns([{ turn: turn('t1', 'running'), items: [item('a', 'userMessage', { text: 'go', clientUserMessageId: 'c1' })] }], null)
    const restored = restoreEchoes(pages, [
      { clientId: 'c1', text: 'go', added: false },
      { clientId: 'c2', text: 'and then lint', added: true },
    ])
    expect(restored.echoes.map((echo) => echo.clientId)).toEqual(['c2'])
  })
})

describe('history pages', () => {
  it('puts older whole turns first, skips turns already loaded, and moves the cursor', () => {
    const t2 = { ...turn('t2', 'completed') }
    const head = historyFromTurns([{ turn: t2, items: [item('b', 'userMessage', { text: 'second' }, { turnId: 't2' })] }], 'older-1')
    const older = prependTurns(
      head,
      [
        { turn: turn('t1', 'completed'), items: [item('a', 'userMessage', { text: 'first' })] },
        { turn: t2, items: [item('b', 'userMessage', { text: 'second' }, { turnId: 't2' })] },
      ],
      null,
    )

    expect(older.turns.map((entry) => entry.id)).toEqual(['t1', 't2'])
    expect(older.items.map((entry) => entry.id)).toEqual(['a', 'b'])
    expect(older.olderCursor).toBeNull()
  })
})

describe('turn-scoped item ids', () => {
  it('pairs approvals and tool results with their own turn when ids repeat across turns', () => {
    const history: ChatHistory = {
      ...emptyHistory(),
      items: [
        item('item_001', 'toolCall', { ...core('EditFile'), callId: 'call_001', arguments: {} }),
        item('item_002', 'toolResult', { ...core('EditFile'), callId: 'call_001', structuredContent: {
          kind: 'fileChange', diffDeferred: true, changes: [{ path: 'src/a.ts', kind: 'update', additions: 3, deletions: 1 }],
        } }),
        item('item_003', 'approvalRequest', { requestId: 'approval_001', approvalType: 'shell', operation: 'npm test', target: 'repo' }),
        item('item_004', 'approvalResponse', { requestId: 'approval_001', approved: true, decision: 'accept' }),
        item('item_001', 'toolCall', { ...core('EditFile'), callId: 'call_001', arguments: { path: 'src/b.ts' } }, { turnId: 't2' }),
        item(
          'item_002',
          'toolResult',
          { ...core('EditFile'), callId: 'call_001', structuredContent: { changes: [{ additions: 7, deletions: 0 }] } },
          { turnId: 't2' },
        ),
        item('item_003', 'approvalRequest', { requestId: 'approval_001', approvalType: 'shell', operation: 'npm run lint', target: 'repo' }, { turnId: 't2' }),
        item('item_004', 'approvalResponse', { requestId: 'approval_001', approved: false, decision: 'decline' }, { turnId: 't2' }),
      ],
    }
    expect(buildTranscript(history)).toMatchObject([
      { kind: 'tool', id: 't1/item_001', verb: 'edited', subject: 'a.ts', added: 3, removed: 1 },
      { kind: 'notice', id: 't1/item_004', notice: 'allowedOnce', detail: 'npm test' },
      { kind: 'tool', id: 't2/item_001', verb: 'edited', subject: 'b.ts', added: 7, removed: 0 },
      { kind: 'notice', id: 't2/item_004', notice: 'rejected', detail: 'npm run lint' },
    ])
  })
})

describe('deferred tool output hydration', () => {
  it('marks deferred tool outputs for on-demand hydration and preserves hydrated items on subsequent deferred merges', () => {
    const execCall = item('call-item-1', 'toolCall', {
      toolName: 'Exec', source: { kind: 'CoreNative', sourceId: 'core-native' },
      presentation: { presentationId: 'core.shell' }, callId: 'call-1', arguments: { command: 'dotnet test' },
    })
    const deferredHistory: ChatHistory = {
      ...emptyHistory(),
      turns: [{ ...turn('t1', 'completed'), error: null, summary: { itemCount: 2 } }],
      items: [
        execCall,
        item('cmd-1', 'commandExecution', { callId: 'call-1', command: 'dotnet test', status: 'completed', aggregatedOutput: '' }, { outputDeferred: true }),
      ],
    }
    expect(buildTranscript(deferredHistory)).toMatchObject([
      { kind: 'tool', id: 't1/call-item-1', deferredDetail: { turnId: 't1', itemId: 'call-item-1', callId: 'call-1' } },
    ])

    const hydrated = withItemDetails(deferredHistory, [
      item('cmd-1', 'commandExecution', { callId: 'call-1', command: 'dotnet test', status: 'completed', aggregatedOutput: 'all tests passed' }),
    ])
    const hydratedEntries = buildTranscript(hydrated)
    expect(hydratedEntries).toMatchObject([
      { kind: 'tool', id: 't1/call-item-1', details: [{ output: 'all tests passed' }] },
    ])
    expect((hydratedEntries[0] as { deferredDetail?: unknown }).deferredDetail).toBeUndefined()

    const merged = replaceTurnItems(hydrated, 't1', [
      execCall,
      item('cmd-1', 'commandExecution', { callId: 'call-1', command: 'dotnet test', status: 'completed', aggregatedOutput: '' }, { outputDeferred: true }),
    ], null)
    const mergedEntries = buildTranscript(merged)
    expect(mergedEntries).toMatchObject([
      { kind: 'tool', id: 't1/call-item-1', details: [{ output: 'all tests passed' }] },
    ])
    expect((mergedEntries[0] as { deferredDetail?: unknown }).deferredDetail).toBeUndefined()
  })

  it('surfaces deferred user message image references in transcript entries', () => {
    const history: ChatHistory = {
      ...emptyHistory(),
      turns: [{ ...turn('t1', 'completed'), error: null }],
      items: [
        item('user-1', 'userMessage', {
          text: 'check this',
          nativeInputParts: [
            { type: 'text', text: 'check this' },
            { type: 'image', imageRef: { turnId: 't1', itemId: 'user-1', index: 1, mediaType: 'image/webp' } },
          ],
        }),
      ],
    }
    expect(buildTranscript(history)).toMatchObject([
      { kind: 'user', images: [{ imageRef: { turnId: 't1', itemId: 'user-1', index: 1, mediaType: 'image/webp' } }] },
    ])
  })
})
