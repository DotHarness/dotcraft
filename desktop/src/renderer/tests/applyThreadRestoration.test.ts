import { afterEach, describe, expect, it } from 'vitest'
import { applyThreadRestoration } from '../stores/applyThreadRestoration'
import { createThreadConversation } from '../stores/conversationStore'
import { applyThreadHistoryHead, getThreadHistory, prepareThreadHistory } from '../stores/threadHistoryStore'
import { releaseThreadState } from '../stores/threadState'
import { useThreadStore } from '../stores/threadStore'
import { makeRestoreResult } from './threadRestorationFixtures'
import type { Thread } from '../types/thread'

const THREAD = 'restored-hydration'

afterEach(() => {
  releaseThreadState(THREAD)
  useThreadStore.getState().reset()
})

describe('conversation restoration hydration', () => {
  it('keeps cached tool payloads while restoring only the authoritative streaming base', () => {
    const store = createThreadConversation(THREAD)
    store.getState().setTurns([{
      id: 'turn', threadId: THREAD, status: 'running', startedAt: '2026-01-01T00:00:00Z',
      items: [
        { id: 'tool', type: 'toolCall', status: 'completed', result: 'loaded output', createdAt: '2026-01-01T00:01:00Z' },
        { id: 'message', type: 'agentMessage', status: 'streaming', text: 'obsolete', createdAt: '2026-01-01T00:02:00Z' },
        { id: 'reasoning', type: 'reasoningContent', status: 'streaming', reasoning: 'old reasoning', createdAt: '2026-01-01T00:03:00Z' }
      ]
    }])
    store.setState({ activeItemId: 'reasoning', streamingMessage: 'obsolete', streamingReasoning: 'old reasoning' })
    const snapshot = makeRestoreResult({
      id: THREAD, originChannel: 'dotcraft-desktop', status: 'active',
      runtime: { running: true, waitingOnApproval: false, waitingOnInput: false, waitingOnPlanConfirmation: false },
      turns: [{
        id: 'turn', threadId: THREAD, status: 'running', startedAt: '2026-01-01T00:00:00Z',
        itemsView: 'summary', itemCount: 3,
        items: [{ id: 'message', type: 'agentMessage', status: 'started', createdAt: '2026-01-01T00:02:00Z', payload: { text: 'snapshot base' } }]
      }]
    } as unknown as Thread)
    applyThreadRestoration(snapshot)
    expect(store.getState()).toMatchObject({
      activeItemId: 'message', streamingMessage: 'snapshot base', streamingReasoning: '', turnStatus: 'running'
    })
    expect(store.getState().turns[0].items.find(item => item.id === 'tool')?.result).toBe('loaded output')
  })

  it('preserves older turns and history gaps loaded during preview when reusedTurnsPage matches', () => {
    const store = createThreadConversation(THREAD)
    prepareThreadHistory(THREAD)
    const headTurn = {
      id: 'turn-2',
      threadId: THREAD,
      status: 'completed' as const,
      startedAt: '2026-01-01T00:02:00Z',
      items: [{ id: 'msg-2', type: 'agentMessage' as const, status: 'completed' as const, createdAt: '2026-01-01T00:02:01Z', text: 'head' }]
    }
    const olderTurn = {
      id: 'turn-1',
      threadId: THREAD,
      status: 'completed' as const,
      startedAt: '2026-01-01T00:01:00Z',
      items: [{ id: 'msg-1', type: 'agentMessage' as const, status: 'completed' as const, createdAt: '2026-01-01T00:01:01Z', text: 'older' }]
    }
    applyThreadHistoryHead(THREAD, [headTurn], 'cursor-before-2')
    const history = getThreadHistory(THREAD)!
    const generationBefore = history.getState().generation
    store.getState().setTurns([olderTurn, headTurn])
    history.setState({ gaps: [{ id: 99, followingTurnId: 'turn-1', olderCursor: 'cursor-before-1', newerCursor: null }] })

    const snapshot = {
      ...makeRestoreResult({
        id: THREAD,
        originChannel: 'dotcraft-desktop',
        status: 'active',
        runtime: { running: false, waitingOnApproval: false, waitingOnInput: false, waitingOnPlanConfirmation: false },
        turns: []
      } as unknown as Thread),
      initialTurnsPage: undefined
    }
    applyThreadRestoration(snapshot, {
      reusedTurnsPage: {
        turns: [{
          id: 'turn-2',
          threadId: THREAD,
          status: 'completed',
          startedAt: '2026-01-01T00:02:00Z',
          items: [{ id: 'msg-2', type: 'agentMessage', status: 'completed', createdAt: '2026-01-01T00:02:01Z', payload: { text: 'head' } }]
        } as unknown as Thread['turns'][number]],
        nextCursor: 'cursor-before-2'
      }
    })

    expect(store.getState().turns.map(turn => turn.id)).toEqual(['turn-1', 'turn-2'])
    expect(history.getState().generation).toBe(generationBefore)
    expect(history.getState().gaps).toEqual([{ id: 99, followingTurnId: 'turn-1', olderCursor: 'cursor-before-1', newerCursor: null }])
  })
})
