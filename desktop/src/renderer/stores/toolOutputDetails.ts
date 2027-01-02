import type { ClientRequestMethods } from '@dotcraft/sdk/contracts'
import { wireItemToConversationItem, type ConversationItem } from '../types/conversation'
import { createHistoryReadQueue } from '../utils/threadHistory'
import { getThreadConversation, type ConversationStore } from './conversationStore'
import { requestThreadConnection } from './threadConnectionStore'
import { refreshTurnFileChanges } from './turnDiffs'

type ReadItems = ClientRequestMethods['thread/items/read']

export interface DeferredToolItemTarget {
  threadId: string
  turnId: string
  itemId: string
  callId?: string
}

type ToolDetailSlice = Pick<ConversationStore, 'turns' | 'itemDiffs' | 'turnDiffs'>
type ToolDetailState = ToolDetailSlice & { workspacePath: string | null }

function isDeferredToolItem(item: ConversationItem): boolean {
  return item.outputDeferred === true
}

function hydrateItems(
  state: ToolDetailState,
  turnId: string,
  page: ReadItems['result']
): ToolDetailSlice {
  const turn = state.turns.find(candidate => candidate.id === turnId)
  if (!turn) return state
  const incoming = new Map<string, ConversationItem>()
  for (const { turnId: id, item, outputDeferred } of page.data) {
    if (id !== turnId) continue
    incoming.set(item.id, wireItemToConversationItem(outputDeferred === true ? { ...item, outputDeferred: true } : item))
  }
  if (!incoming.size) return state

  let changed = false
  const items = turn.items.map(existing => {
    const hydrated = incoming.get(existing.id)
    if (!hydrated) return existing
    changed = true
    return {
      ...existing,
      ...hydrated,
      outputDeferred: hydrated.outputDeferred ? true : undefined
    }
  })
  if (!changed) return state
  const updatedTurn = { ...turn, items }
  const turns = state.turns.map(candidate => candidate.id === turnId ? updatedTurn : candidate)
  return { turns, ...refreshTurnFileChanges(turns, turnId, state.itemDiffs, state.turnDiffs, state.workspacePath ?? undefined) }
}

interface Batch {
  demand: Map<string, { target: DeferredToolItemTarget; users: Array<() => boolean> }>
  load: Promise<void>
}

interface Reader {
  collecting: Map<string, Batch>
  pending: Map<string, Promise<void>>
}

const readers = new WeakMap<object, Reader>()
const readDetail = createHistoryReadQueue(4)

export function readToolItemDetails(
  owner: object,
  targets: DeferredToolItemTarget[],
  current: () => ToolDetailState | undefined,
  request: (params: ReadItems['params'], onResponse: (page: ReadItems['result']) => void) => Promise<unknown>,
  update: (state: ToolDetailSlice) => void,
  isNeeded = () => true
): Promise<void> {
  if (!targets.length) return Promise.resolve()
  if (!readers.has(owner)) readers.set(owner, { collecting: new Map(), pending: new Map() })
  const { collecting, pending } = readers.get(owner)!

  function startBatch(turnId: string, threadId: string): Batch {
    const demand: Batch['demand'] = new Map()
    const load = Promise.resolve().then(() => {
      if (collecting.get(turnId) === batch) collecting.delete(turnId)
      return readDetail(async () => {
        const state = current()
        if (!state) return
        const turn = state.turns.find(candidate => candidate.id === turnId)
        if (!turn) return
        const needed: DeferredToolItemTarget[] = []
        for (const [key, entry] of demand) {
          const hasDeferred = turn.items.some(item =>
            isDeferredToolItem(item)
            && (item.id === entry.target.itemId || (entry.target.callId != null && item.toolCallId === entry.target.callId))
          )
          if (hasDeferred && entry.users.some(active => active())) {
            needed.push(entry.target)
          } else {
            demand.delete(key)
            pending.delete(key)
          }
        }
        if (!needed.length) return

        const callIds = [...new Set(needed.map(target => target.callId).filter((id): id is string => Boolean(id)))]
        const itemIds = [...new Set(needed.filter(target => !target.callId).map(target => target.itemId))]

        const runQuery = async (params: ReadItems['params']): Promise<void> => {
          await request(params, page => {
            const latest = current()
            if (latest) update(hydrateItems(latest, turnId, page))
          })
        }

        for (let i = 0; i < callIds.length; i += 100) {
          await runQuery({ threadId, turnId, callIds: callIds.slice(i, i + 100) })
        }
        for (let i = 0; i < itemIds.length; i += 100) {
          await runQuery({ threadId, turnId, itemIds: itemIds.slice(i, i + 100) })
        }
      })
    }).finally(() => {
      for (const key of demand.keys()) pending.delete(key)
    })
    const batch: Batch = { demand, load }
    collecting.set(turnId, batch)
    return batch
  }

  const loads = new Set<Promise<void>>()
  for (const target of targets) {
    const key = target.turnId + ':' + (target.callId ?? target.itemId)
    const running = pending.get(key)
    if (running) {
      loads.add(running)
      continue
    }
    const batch = collecting.get(target.turnId) ?? startBatch(target.turnId, target.threadId)
    const entry = batch.demand.get(key)
    if (entry) entry.users.push(isNeeded)
    else batch.demand.set(key, { target, users: [isNeeded] })
    pending.set(key, batch.load)
    loads.add(batch.load)
  }
  return Promise.all(loads).then(() => undefined)
}

export function loadToolItemDetails(targets: DeferredToolItemTarget[], isNeeded = () => true): Promise<void> {
  if (!targets.length) return Promise.resolve()
  const { threadId } = targets[0]
  const store = getThreadConversation(threadId)
  if (!store) return Promise.resolve()
  return readToolItemDetails(
    store,
    targets,
    () => getThreadConversation(threadId) === store ? store.getState() : undefined,
    (params, onResponse) => requestThreadConnection(threadId, 'thread/items/read', params, undefined, { onResponse }),
    change => store.setState(change),
    isNeeded
  )
}
