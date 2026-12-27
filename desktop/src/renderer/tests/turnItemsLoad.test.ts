import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getThreadConversation, useConversationStore } from '../stores/conversationStore'
import { openThreadState, releaseThreadState } from '../stores/threadState'
import { useConnectionStore } from '../stores/connectionStore'
import { registerThreadConnection } from '../stores/threadConnectionStore'
import { useThreadStore } from '../stores/threadStore'
import { releaseOlderTurnDetails } from '../stores/turnDetailRetention'
import { mergeRestoredTurns } from '../stores/turnItemsHydration'
import { placeResponses } from '../components/conversation/responseRuns'
import { finishToolCallReveal, requestToolCallReveal, useToolCallRevealStore } from '../stores/toolCallRevealStore'
import type { Thread } from '../types/thread'
import { loadAllTurnItems, loadTurnItems, useTurnItemsLoadStore } from '../stores/turnItemsLoadStore'
import type { ConversationItem, ConversationTurn } from '../types/conversation'

const THREAD = 'paged-items'
const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString()
const item = (id: string, minute: number, extra: Partial<ConversationItem> = {}): ConversationItem => ({
  id, type: 'agentMessage', status: 'completed', text: id, createdAt: at(minute), ...extra
})
const turn = (id = 'turn-1'): ConversationTurn => ({
  id, threadId: THREAD, status: 'completed', startedAt: at(0),
  items: [item('last', 9)], summary: { itemCount: 201 }
})

function installServer(read: (params: any) => Promise<any> | any) {
  const request = vi.fn(async (_method, params, _timeout, options) => {
    const page = await read(params)
    options?.onResponse?.(page)
    return page
  })
  vi.stubGlobal('window', { api: { appServer: { sendRequest: request } } })
  return request
}

function page(items: ConversationItem[], nextCursor: string | null = null) {
  return { data: items.map(value => ({ turnId: 'turn-1', item: {
    ...value, payload: { text: value.text, phase: value.phase }
  } })), nextCursor }
}

describe('Turn Item loading', () => {
  beforeEach(() => {
    releaseThreadState(THREAD)
    openThreadState(THREAD)
    useConversationStore.getState().setTurns([turn()])
    useTurnItemsLoadStore.setState({ statuses: {} })
  })
  afterEach(() => {
    releaseThreadState(THREAD)
    vi.unstubAllGlobals()
  })

  describe('recoverable history budget', () => {
    const connection = { connectionKey: 'project', connectionId: 'origin' }
    const transcript = () => useConversationStore.getState().turns
    function trim(firstMounted: number, turns = transcript()): void {
      releaseOlderTurnDetails(THREAD, turns, firstMounted, placeResponses(turns, {
        shown: () => true, separated: () => false
      }))
    }

    beforeEach(() => {
      registerThreadConnection(THREAD, { ...connection, workspaceKey: 'project', threadId: THREAD, capabilities: null })
      useConnectionStore.setState({ ...connection, status: 'connected' })
      useThreadStore.setState({ activeThreadId: THREAD, activeThread: { id: THREAD } as Thread })
      const state = useConversationStore.getState()
      const turns = Array.from({ length: 11 }, (_, index) => ({
        ...turn(`turn-${index}`), summary: { itemCount: 100 }
      }))
      state.setTurns(turns)
      const details = Array.from({ length: 99 }, (_, i) => item(`step-${i}`, 1, { type: 'reasoningContent' }))
      for (const turn of turns) state.applyTurnItemsPage(turn.id, details, null)
    })

    afterEach(() => {
      useConnectionStore.getState().reset()
      useThreadStore.getState().reset()
    })

    it('does not trim temporary conversations or replace details on a stale render', () => {
      const original = transcript()
      useThreadStore.setState({ activeThread: { id: THREAD, ephemeral: true } as Thread })
      trim(10)
      expect(transcript()).toBe(original)
      useThreadStore.setState({ activeThread: { id: THREAD } as Thread })
      const latest = original.slice()
      useConversationStore.setState({ turns: latest })
      trim(10, original)
      expect(transcript()).toBe(latest)
    })

    it('never releases from a stale connection or while locating an unloaded tool', () => {
      const original = transcript()
      useConnectionStore.setState({ connectionId: 'reconnected' })
      trim(10)
      expect(transcript()).toBe(original)
      useConnectionStore.setState(connection)
      requestToolCallReveal(THREAD, { callId: 'target' })
      try {
        trim(10)
        expect(transcript()).toBe(original)
      } finally {
        finishToolCallReveal(useToolCallRevealStore.getState().request!.nonce)
      }
      trim(10)
      expect(transcript().filter(t => t.summary)).toHaveLength(7)
      expect(transcript()[0]).toMatchObject({ summary: { itemCount: 100 }, items: [{ id: 'last' }] })
      expect(transcript()[7]).toBe(original[7])
    })

    it('can trim restored details only when the summary still matches their origin', () => {
      const summaries = transcript().map(({ id }) => ({ ...turn(id), summary: { itemCount: 100 } }))
      summaries[0].items = [item('step-1', 1)]
      const restored = mergeRestoredTurns(transcript(), summaries)
      useConversationStore.setState({ turns: restored })
      trim(10)
      expect(transcript()[0]).toBe(restored[0])
      expect(transcript()[1]).toMatchObject({ summary: { itemCount: 100 }, items: [{ id: 'last' }] })
    })

    it('keeps partial pages, live data, unfinished commands and gallery images', () => {
      const turns = transcript().slice()
      turns[0] = { ...turns[0], summary: { itemCount: 150, nextCursor: 'partial' } }
      turns[1] = { ...turns[1], detailOrigin: undefined }
      turns[2] = { ...turns[2], items: [...turns[2].items, item('command', 8, { type: 'commandExecution', terminalRunning: true })] }
      turns[3] = { ...turns[3], items: [...turns[3].items, item('media', 8, { type: 'toolResult', contentItems: [{ type: 'image' }] })] }
      useConversationStore.setState({ turns })
      trim(5)
      for (const i of [0, 1, 2, 3]) expect(transcript()[i]).toBe(turns[i])
      expect(transcript()[4].items).toHaveLength(1)
    })
  })

  it('keeps a partial Turn, reuses its summary Items, and continues only when requested', async () => {
    const request = installServer(params => params.cursor == null
      ? page([item('first', 1)], 'remaining') : page([item('last', 9)]))

    const a = loadTurnItems(THREAD, 'turn-1')
    expect(loadTurnItems(THREAD, 'turn-1')).toBe(a)
    await a
    expect(request).toHaveBeenCalledTimes(1)
    expect(useConversationStore.getState().turns[0]).toMatchObject({
      summary: { itemCount: 201, nextCursor: 'remaining' },
      items: [{ id: 'first' }, { id: 'last' }]
    })

    await loadTurnItems(THREAD, 'turn-1')
    expect(request.mock.calls[1][1]).toMatchObject({ cursor: 'remaining', limit: 100 })
    expect(useConversationStore.getState().turns[0].summary).toBeUndefined()
    expect(useConversationStore.getState().turns[0].items.map(value => value.id)).toEqual(['first', 'last'])
    await loadTurnItems(THREAD, 'turn-1')
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('reads all remaining pages only for explicit expansion', async () => {
    const request = installServer(params => params.cursor == null
      ? page([item('first', 1)], 'next') : page([item('last', 9)]))
    await loadAllTurnItems(THREAD, 'turn-1')
    expect(request).toHaveBeenCalledTimes(2)
    expect(useConversationStore.getState().turns[0].summary).toBeUndefined()
  })

  it('does not launch queued detail work after its viewport is no longer relevant', async () => {
    useConversationStore.getState().setTurns(Array.from({ length: 5 }, (_, index) => turn(`turn-${index}`)))
    const releases: Array<() => void> = []
    const request = installServer(() => new Promise(resolve => { releases.push(() => resolve(page([]))) }))
    let current = true
    const loading = Promise.all(Array.from({ length: 5 }, (_, index) =>
      loadTurnItems(THREAD, `turn-${index}`, () => current)))
    expect(request).toHaveBeenCalledTimes(4)
    current = false
    for (const release of releases) release()
    await loading
    expect(request).toHaveBeenCalledTimes(4)
    expect(useConversationStore.getState().turns[0].items.map(value => value.id)).toEqual(['last'])
    expect(useTurnItemsLoadStore.getState().statuses).toEqual({})
  })

  it('seeds the live text base synchronously before subsequent deltas are delivered', async () => {
    useConversationStore.setState({ activeTurnId: 'turn-1', activeItemId: 'live', streamingMessage: 'old' })
    installServer(() => page([item('live', 3, { status: 'streaming', text: 'complete base' })], 'next'))
    await loadTurnItems(THREAD, 'turn-1')
    expect(useConversationStore.getState().streamingMessage).toBe('complete base')
    useConversationStore.getState().onAgentMessageDelta(' suffix')
    await vi.waitFor(() => expect(useConversationStore.getState().streamingMessage).toBe('complete base suffix'))
  })

  it('does not regress a completed live terminal when an older page arrives', async () => {
    const finished = item('exec', 2, {
      type: 'toolCall', toolName: 'Exec', status: 'completed', toolCallId: 'call-1',
      executionStatus: 'completed', terminalRunning: false, aggregatedOutput: 'done', exitCode: 0
    })
    useConversationStore.getState().setTurns([{ ...turn(), items: [finished, item('last', 9)] }])
    useConversationStore.getState().applyTurnItemsPage('turn-1', [{
      ...finished, executionStatus: 'inProgress', terminalRunning: true, aggregatedOutput: 'old', exitCode: null
    }], 'more')
    expect(useConversationStore.getState().turns[0].items[0]).toMatchObject({
      executionStatus: 'completed', terminalRunning: false, aggregatedOutput: 'done', exitCode: 0
    })
  })

  it('ignores an in-flight page after the conversation is released and reopened', async () => {
    let finish!: (page: unknown) => void
    installServer(() => new Promise(resolve => { finish = resolve }))
    const old = getThreadConversation(THREAD)
    const loading = loadTurnItems(THREAD, 'turn-1')
    releaseThreadState(THREAD)
    openThreadState(THREAD)
    useConversationStore.getState().setTurns([turn()])
    finish(page([item('obsolete', 1)]))
    await loading
    expect(getThreadConversation(THREAD)).not.toBe(old)
    expect(useConversationStore.getState().turns[0].items.map(value => value.id)).toEqual(['last'])
  })
})
