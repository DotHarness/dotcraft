import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openThreadState, prepareThreadState, releaseThreadState } from '../stores/threadState'
import { getThreadConversation } from '../stores/conversationStore'
import { registerThreadConnection } from '../stores/threadConnectionStore'
import { loadToolItemDetails } from '../stores/toolOutputDetails'
import { mergeRestoredTurns, mergeTurnItemsPage } from '../stores/turnItemsHydration'
import { readTurnItemsPage } from '../utils/threadHistory'
import { wireItemToConversationItem, type ConversationTurn } from '../types/conversation'

describe('deferred tool output hydration', () => {
  const threadId = 'thread-deferred'
  const target = {
    threadId,
    workspaceKey: 'ws',
    connectionKey: 'ws',
    connectionId: 'conn-1',
    capabilities: null
  }

  beforeEach(() => {
    releaseThreadState(threadId)
    prepareThreadState(threadId)
    registerThreadConnection(threadId, target)
    openThreadState(threadId)
  })

  it('maps outer ThreadItemListEntry.outputDeferred onto items and hydrates batched callIds through thread/items/read', async () => {
    const listPage = await readTurnItemsPage(
      async () => ({
        data: [
          {
            turnId: 'turn-1',
            outputDeferred: true,
            item: {
              id: 'cmd-1',
              type: 'commandExecution',
              status: 'completed',
              createdAt: '2026-12-01T00:00:01Z',
              payload: { callId: 'c1', command: 'dotnet test', status: 'completed', exitCode: 0, aggregatedOutput: '' }
            }
          },
          {
            turnId: 'turn-1',
            outputDeferred: true,
            item: {
              id: 'mcp-1',
              type: 'mcpToolCall',
              status: 'completed',
              createdAt: '2026-12-01T00:00:02Z',
              payload: { callId: 'c2', toolName: 'QueryDocs', status: 'completed', content: [] }
            }
          }
        ],
        nextCursor: null
      }),
      threadId,
      'turn-1'
    )
    const mappedItems = listPage.items.map(wireItemToConversationItem)
    expect(mappedItems[0].outputDeferred).toBe(true)
    expect(mappedItems[1].outputDeferred).toBe(true)

    const store = getThreadConversation(threadId)!
    store.getState().setTurns([{
      id: 'turn-1',
      threadId,
      status: 'completed',
      startedAt: '2026-12-01T00:00:00Z',
      items: mappedItems
    }])

    const sendConnectionRequest = vi.fn(async (_key, method, params, _timeout, options) => {
      expect(method).toBe('thread/items/read')
      expect(params).toEqual({ threadId, turnId: 'turn-1', callIds: ['c1', 'c2'] })
      const result = {
        data: [
          {
            turnId: 'turn-1',
            item: {
              id: 'cmd-1',
              type: 'commandExecution',
              status: 'completed',
              createdAt: '2026-12-01T00:00:01Z',
              payload: { callId: 'c1', command: 'dotnet test', status: 'completed', exitCode: 0, aggregatedOutput: 'full terminal output' }
            }
          },
          {
            turnId: 'turn-1',
            item: {
              id: 'mcp-1',
              type: 'mcpToolCall',
              status: 'completed',
              createdAt: '2026-12-01T00:00:02Z',
              payload: { callId: 'c2', toolName: 'QueryDocs', status: 'completed', content: [{ type: 'text', text: 'full mcp text' }] }
            }
          }
        ]
      }
      options?.onResponse?.(result)
      return result
    })
    vi.stubGlobal('window', { api: { appServer: { sendConnectionRequest } } })
    try {
      await Promise.all([
        loadToolItemDetails([{ threadId, turnId: 'turn-1', itemId: 'cmd-1', callId: 'c1' }]),
        loadToolItemDetails([{ threadId, turnId: 'turn-1', itemId: 'mcp-1', callId: 'c2' }])
      ])
    } finally { vi.unstubAllGlobals() }

    expect(sendConnectionRequest).toHaveBeenCalledTimes(1)
    const items = store.getState().turns[0].items
    expect(items[0].outputDeferred).toBeUndefined()
    expect(items[0].aggregatedOutput).toBe('full terminal output')
    expect(items[1].outputDeferred).toBeUndefined()
    expect(items[1].result).toBe('full mcp text')
  })

  it('preserves already hydrated tool outputs when deferred payloads arrive later', () => {
    const hydratedTurn: ConversationTurn = {
      id: 'turn-1',
      threadId,
      status: 'completed',
      startedAt: '2026-12-01T00:00:00Z',
      items: [
        {
          id: 'cmd-1',
          type: 'commandExecution',
          status: 'completed',
          toolCallId: 'c1',
          aggregatedOutput: 'full terminal output',
          createdAt: '2026-12-01T00:00:01Z'
        }
      ]
    }
    const deferredIncoming: ConversationTurn = {
      ...hydratedTurn,
      items: [{ ...hydratedTurn.items[0], aggregatedOutput: '', outputDeferred: true }]
    }

    const restored = mergeRestoredTurns([hydratedTurn], [deferredIncoming])[0]
    expect(restored.items[0].outputDeferred).toBeUndefined()
    expect(restored.items[0].aggregatedOutput).toBe('full terminal output')

    const paged = mergeTurnItemsPage(hydratedTurn, deferredIncoming.items, null)
    expect(paged.items[0].outputDeferred).toBeUndefined()
    expect(paged.items[0].aggregatedOutput).toBe('full terminal output')
  })

  it('registers subsequent subscribers when deduplicating a queued read across mount/cleanup/remount', async () => {
    const store = getThreadConversation(threadId)!
    store.getState().setTurns([{
      id: 'turn-1',
      threadId,
      status: 'completed',
      startedAt: '2026-12-01T00:00:00Z',
      items: [{
        id: 'cmd-1',
        type: 'commandExecution',
        status: 'completed',
        toolCallId: 'c1',
        outputDeferred: true,
        aggregatedOutput: '',
        createdAt: '2026-12-01T00:00:01Z'
      }]
    }])

    const sendConnectionRequest = vi.fn(async (_key, _method, _params, _timeout, options) => {
      const result = {
        data: [{
          turnId: 'turn-1',
          item: {
            id: 'cmd-1',
            type: 'commandExecution',
            status: 'completed',
            createdAt: '2026-12-01T00:00:01Z',
            payload: { callId: 'c1', command: 'echo ok', status: 'completed', exitCode: 0, aggregatedOutput: 'hydrated after remount' }
          }
        }]
      }
      options?.onResponse?.(result)
      return result
    })
    vi.stubGlobal('window', { api: { appServer: { sendConnectionRequest } } })
    let firstActive = true
    const secondActive = true
    const targetItem = { threadId, turnId: 'turn-1', itemId: 'cmd-1', callId: 'c1' }
    try {
      const first = loadToolItemDetails([targetItem], () => firstActive)
      firstActive = false
      const second = loadToolItemDetails([targetItem], () => secondActive)
      await Promise.all([first, second])
    } finally { vi.unstubAllGlobals() }

    expect(sendConnectionRequest).toHaveBeenCalledTimes(1)
    expect(store.getState().turns[0].items[0].outputDeferred).toBeUndefined()
    expect(store.getState().turns[0].items[0].aggregatedOutput).toBe('hydrated after remount')
  })
})
