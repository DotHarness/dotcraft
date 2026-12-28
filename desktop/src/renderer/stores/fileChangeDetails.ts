import type { ClientRequestMethods } from '@dotcraft/sdk/contracts'
import { wireItemToConversationItem, type ConversationItem } from '../types/conversation'
import type { DeferredFileChange } from '../types/toolCall'
import { createHistoryReadQueue } from '../utils/threadHistory'
import { parseFileChangeStructuredContent } from '../utils/unifiedDiff'
import { getThreadConversation, type ConversationStore } from './conversationStore'
import { requestThreadConnection } from './threadConnectionStore'
import { refreshTurnFileChanges } from './turnDiffs'

type ReadItems = ClientRequestMethods['thread/items/read']

type FileChanges = Pick<ConversationStore, 'turns' | 'itemDiffs' | 'turnDiffs'>
type FileChangeState = FileChanges & { workspacePath: string | null }

function hydratePairs(
  state: FileChangeState,
  turnId: string,
  targets: DeferredFileChange[],
  page: ReadItems['result']
): FileChanges {
  const turn = state.turns.find(turn => turn.id === turnId)
  if (!turn) return state
  const incoming = new Map<string, ConversationItem>()
  for (const { turnId: id, item } of page.data) {
    if (id !== turnId || (item.type !== 'toolCall' && item.type !== 'toolResult')) continue
    incoming.set(item.id, wireItemToConversationItem(item))
  }

  const calls = new Map(targets.map(target => [target.callId, target]))
  const details = new Map<string, Pick<ConversationItem, 'arguments' | 'structuredResult'>>()
  for (const result of turn.items) {
    if (result.type !== 'toolResult' || !result.toolCallId) continue
    const target = calls.get(result.toolCallId)
    if (!target || state.itemDiffs.get(target.itemId)?.deferred?.callId !== target.callId) continue
    const call = incoming.get(target.itemId)
    const original = incoming.get(result.id)
    if (call?.type !== 'toolCall' || original?.type !== 'toolResult'
      || call.toolCallId !== target.callId || original.toolCallId !== target.callId) continue
    const content = parseFileChangeStructuredContent(original.structuredResult)
    if (!content?.changes.length || content.diffDeferred) continue
    details.set(call.id, { arguments: call.arguments, structuredResult: original.structuredResult })
    details.set(original.id, { structuredResult: original.structuredResult })
  }
  if (!details.size) return state
  const items = turn.items.map(item => details.has(item.id) ? { ...item, ...details.get(item.id) } : item)
  const turns = state.turns.map(candidate => candidate === turn ? { ...turn, items } : candidate)
  return {
    turns,
    ...refreshTurnFileChanges(turns, turnId, state.itemDiffs, state.turnDiffs, state.workspacePath ?? undefined)
  }
}

interface Batch {
  demand: Map<string, Array<() => boolean>>
  load: Promise<void>
}

const readDetail = createHistoryReadQueue(4)
const readers = new WeakMap<object, { collecting: Map<string, Batch>; pending: Map<string, Batch> }>()

export async function readFileChanges(
  owner: object,
  targets: DeferredFileChange[],
  current: () => FileChangeState | undefined,
  request: (params: ReadItems['params'], apply: (page: ReadItems['result']) => void) => Promise<unknown>,
  update: (change: FileChanges) => void,
  isNeeded: () => boolean
): Promise<void> {
  if (!readers.has(owner)) readers.set(owner, { collecting: new Map(), pending: new Map() })
  const { collecting, pending } = readers.get(owner)!

  function startBatch({ turnId, threadId }: DeferredFileChange): Batch {
    const demand: Batch['demand'] = new Map()
    // Wait one microtask to batch rows expanded in the same render.
    const load = Promise.resolve().then(() => {
      if (collecting.get(turnId) === batch) collecting.delete(turnId)
      return readDetail(async () => {
        const state = current()
        if (!state) return
        const needed: DeferredFileChange[] = []
        for (const [itemId, users] of demand) {
          const target = state.itemDiffs.get(itemId)?.deferred
          if (target && users.some(active => active())) needed.push(target)
          else {
            demand.delete(itemId)
            pending.delete(itemId)
          }
        }
        if (!needed.length) return
        await request({ threadId, turnId, callIds: needed.map(target => target.callId) }, page => {
          const state = current()
          if (state) update(hydratePairs(state, turnId, needed, page))
        })
      })
    }).finally(() => {
      for (const id of demand.keys()) pending.delete(id)
    })
    const batch: Batch = { demand, load }
    collecting.set(turnId, batch)
    return batch
  }

  const loads = new Set<Promise<void>>()
  const calls = targets.flatMap(target => target.related ?? target)
  for (const target of calls) {
    const { turnId, itemId } = target
    const batch = pending.get(itemId) ?? collecting.get(turnId) ?? startBatch(target)
    batch.demand.set(itemId, [...(batch.demand.get(itemId) ?? []), isNeeded])
    if (batch.demand.size === 100 && collecting.get(turnId) === batch) collecting.delete(turnId)
    pending.set(itemId, batch)
    loads.add(batch.load)
  }
  await Promise.all(loads)
  if (!isNeeded()) return
  const state = current()
  if (!state || calls.some(target => !state.itemDiffs.has(target.itemId) || state.itemDiffs.get(target.itemId)?.deferred)) {
    throw new Error('File change details unavailable')
  }
}

export async function loadFileChanges(targets: DeferredFileChange[], isNeeded = () => true): Promise<void> {
  const { threadId } = targets[0]
  const store = getThreadConversation(threadId)
  if (!store) throw new Error('Conversation unavailable')
  await readFileChanges(store, targets,
    () => getThreadConversation(threadId) === store ? store.getState() : undefined,
    (params, onResponse) => requestThreadConnection(threadId, 'thread/items/read', params, undefined, { onResponse }),
    change => store.setState(change), isNeeded)
}
