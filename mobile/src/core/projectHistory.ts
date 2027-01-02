import type { ThreadItemsListResult, ThreadTurnsListResult } from '@dotcraft/sdk/contracts'
import type { DotCraftWireClient } from '@dotcraft/sdk/wire'
import { WRAP_UP_TOOL } from '@dotcraft/sdk/wrap-up'
import { deferredChangeCallId, itemFromEntry, itemFromWire, type TurnPageEntry } from './history'
import { ReadQueue } from './readQueue'
import { chatKey, type ComputerAction, type ComputerState } from './state'
import type { Store } from './store'

export const OPENING_TURNS_PAGE = {
  limit: 5,
  itemsView: 'summary',
  summaryTools: [
    { name: 'CreatePlan' },
    { name: 'TodoWrite' },
    { name: 'Workflow' },
    { name: 'Automation' },
    { name: 'CreateThread', namespace: 'desktop_conversation' },
    { name: 'SendMessageToThread', namespace: 'desktop' },
    WRAP_UP_TOOL,
  ],
}

export function turnPage(page: ThreadTurnsListResult): { turns: TurnPageEntry[]; nextCursor: string | null } {
  return { turns: [...page.data].reverse().map((turn) => ({ turn, items: turn.items ?? [] })), nextCursor: page.nextCursor ?? null }
}

export async function readTurnPage(client: DotCraftWireClient, threadId: string, cursor: string | null) {
  return turnPage(await client.request('thread/turns/list', {
    threadId, ...OPENING_TURNS_PAGE, sortDirection: 'descending', ...(cursor ? { cursor } : {}),
  }))
}

const DEFERRED_TURN_ITEM_OUTPUT = { commandExecution: true, mcpToolCall: true } as const

function itemPage(page: ThreadItemsListResult) {
  return {
    items: page.data.map(itemFromEntry),
    nextCursor: page.nextCursor ?? null,
  }
}

export async function readTurnItems(
  client: DotCraftWireClient, threadId: string, turnId: string, cursor?: string | null,
  onResponse?: (page: ReturnType<typeof itemPage>) => void,
) {
  const page = await client.request('thread/items/list', {
    threadId, turnId, limit: 100, sortDirection: 'ascending', deferOutput: DEFERRED_TURN_ITEM_OUTPUT, ...(cursor ? { cursor } : {}),
  }, undefined, { onResponse: (result) => onResponse?.(itemPage(result)) })
  return itemPage(page)
}

export class ProjectHistoryLoader {
  private readonly workers = new ReadQueue(4)
  private readonly items = new Map<string, Promise<void>>()
  private readonly older = new Set<string>()

  constructor(
    private readonly projectId: string,
    private readonly store: Store<ComputerState, ComputerAction>,
    private readonly client: () => DotCraftWireClient,
    private readonly beforeApply: (threadId: string) => void,
  ) {}

  private queueItems(
    threadId: string, turnId: string, kind: string,
    read: (client: DotCraftWireClient, key: string) => Promise<void>,
  ): Promise<void> {
    const slot = JSON.stringify([threadId, turnId, kind])
    const pending = this.items.get(slot)
    if (pending) return pending
    const client = this.client()
    const loading = this.workers.run(async () => {
      if (this.client() === client) await read(client, chatKey(this.projectId, threadId))
    }).finally(() => this.items.delete(slot))
    this.items.set(slot, loading)
    return loading
  }

  loadTurnItems(threadId: string, turnId: string): Promise<void> {
    return this.queueItems(threadId, turnId, 'page', async (client, key) => {
      const turn = this.store.getState().details[key]?.history.turns.find((entry) => entry.id === turnId)
      if (!turn?.summary) return
      await readTurnItems(client, threadId, turnId, turn.itemsCursor, (page) => {
        if (this.client() !== client) return
        this.beforeApply(threadId)
        this.store.dispatch({ type: 'turnItemsLoaded', key, turnId, ...page })
      })
    })
  }

  loadChangeDetails(threadId: string, turnId: string): Promise<void> {
    return this.queueItems(threadId, turnId, 'changes', async (client, key) => {
      const history = this.store.getState().details[key]?.history
      if (!history || history.diffs?.[turnId]) return
      const ids = new Set<string>()
      for (const item of history.items) {
        if (item.turnId !== turnId) continue
        const callId = deferredChangeCallId(item)
        if (callId) ids.add(callId)
      }
      const calls = [...ids]
      for (let start = 0; start < calls.length; start += 100) {
        const callIds = calls.slice(start, start + 100)
        const { data } = await client.request('thread/items/read', { threadId, turnId, callIds })
        if (this.client() !== client) return
        this.store.dispatch({ type: 'changeDetailsLoaded', key, items: data.map(({ item }) => itemFromWire(item)) })
      }
    })
  }

  loadItemDetail(threadId: string, turnId: string, target: { itemId: string; callId?: string }): Promise<void> {
    const detailKey = `detail:${target.callId ?? target.itemId}`
    return this.queueItems(threadId, turnId, detailKey, async (client, key) => {
      const params = target.callId
        ? { threadId, turnId, callIds: [target.callId] }
        : { threadId, turnId, itemIds: [target.itemId] }
      const { data } = await client.request('thread/items/read', params)
      if (this.client() !== client) return
      this.store.dispatch({ type: 'itemDetailsLoaded', key, items: data.map(itemFromEntry) })
    })
  }

  async loadOlder(threadId: string): Promise<void> {
    const client = this.client()
    const key = chatKey(this.projectId, threadId)
    const cursor = this.store.getState().details[key]?.history.olderCursor
    if (!cursor || this.older.has(threadId)) return
    this.older.add(threadId)
    this.store.dispatch({ type: 'olderLoading', key, value: true })
    try {
      const page = await readTurnPage(client, threadId, cursor)
      if (this.client() === client) this.store.dispatch({ type: 'olderLoaded', key, cursor, turns: page.turns, olderCursor: page.nextCursor })
    } finally {
      this.older.delete(threadId)
      this.store.dispatch({ type: 'olderLoading', key, value: false })
    }
  }
}
