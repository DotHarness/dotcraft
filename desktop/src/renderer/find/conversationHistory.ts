import type { ClientRequestMethods } from '@dotcraft/sdk/contracts'
import { useEffect, useRef } from 'react'
import { getThreadConversation } from '../stores/conversationStore'
import { useFindStore } from '../stores/findStore'
import { requestThreadConnection } from '../stores/threadConnectionStore'
import { openThreadHistoryAround, useThreadHistoryStore } from '../stores/threadHistoryStore'
import { loadAllTurnItems } from '../stores/turnItemsLoadStore'
import type { ConversationTurn } from '../types/conversation'
import { messageKey } from './conversationBlocks'
import { MAX_FIND_MATCHES, type FindMessage, type FindSegment } from './types'

type SearchPage = ClientRequestMethods['thread/searchOccurrences']['result']

function incomplete(turn: ConversationTurn): boolean {
  return !!turn.summary && turn.summary.itemCount > turn.items.length
}

async function searchHistory(threadId: string, query: string, signal: AbortSignal): Promise<SearchPage> {
  const data: SearchPage['data'] = []
  let cursor: string | null | undefined
  do {
    const page: SearchPage = await requestThreadConnection(threadId, 'thread/searchOccurrences', {
      threadId, searchTerm: query, limit: Math.min(100, MAX_FIND_MATCHES - data.length),
      ...(cursor ? { cursor } : {})
    })
    signal.throwIfAborted()
    data.push(...page.data)
    cursor = page.nextCursor
  } while (cursor && data.length < MAX_FIND_MATCHES)
  return { data, nextCursor: cursor }
}

export function useConversationHistorySearch(threadId: string | null, turns?: readonly ConversationTurn[]) {
  const query = useFindStore(state => state.searchedQuery)
  const history = useThreadHistoryStore(state => state.threadId === threadId ? state : null)
  const needed = !!turns && !!query && (!!history?.gaps.length || turns.some(incomplete))
  const generation = history?.generation
  const result = useRef<SearchPage | null>(null)

  useEffect(() => {
    if (!threadId || !needed) return
    const controller = new AbortController()
    void searchHistory(threadId, query, controller.signal).then(page => {
      if (controller.signal.aborted || useFindStore.getState().searchedQuery !== query) return
      result.current = page
      useFindStore.getState().searchNow()
    }, () => undefined)
    return () => {
      controller.abort()
      result.current = null
    }
  }, [threadId, generation, needed, query])

  return (term: string, local: FindSegment[]) => {
    const page = result.current
    if (!page || !needed || !turns || query !== term) return local
    return { segments: mergeHistory(turns, local, page.data), isCapped: !!page.nextCursor }
  }
}

function mergeHistory(turns: readonly ConversationTurn[], local: FindSegment[], hits: SearchPage['data']): FindSegment[] {
  const positions = new Map<string, number>()
  const omitted = new Map<string, number | null>()
  let index = 0
  for (const turn of turns) {
    let lastReply: number | undefined
    for (const item of turn.items) {
      if (item.type !== 'userMessage' && item.type !== 'agentMessage') continue
      const key = messageKey(turn.id, item.id)
      if (item.type === 'agentMessage') lastReply = index
      while (local[index]?.key === key) index++
      positions.set(key, index)
    }
    omitted.set(turn.id, incomplete(turn) ? lastReply ?? index : null)
  }

  const merged: FindSegment[] = []
  let next = 0
  for (const { turnId, itemId, snippet, snippetMatchRange, turnCursor } of hits) {
    const key = messageKey(turnId, itemId)
    const position = positions.get(key)
    const boundary = position ?? omitted.get(turnId)
    if (boundary === null) continue
    while (boundary !== undefined && next < boundary) merged.push(local[next++])
    if (position !== undefined) continue
    merged.push({ key, text: snippet, matchRange: snippetMatchRange, message: { turnId, itemId, turnCursor } })
  }
  return merged.concat(local.slice(next))
}

export async function loadFindMessage(threadId: string, message: FindMessage, signal: AbortSignal) {
  const { turnId, itemId, turnCursor } = message
  const current = () => getThreadConversation(threadId)?.getState().turns.find(turn => turn.id === turnId)
  if (!current() && turnCursor) {
    const loaded = await openThreadHistoryAround(threadId, { backwardsCursor: turnCursor, offset: 0 }, signal)
    if (loaded !== turnId || signal.aborted) return
  }
  const item = () => current()?.items.find(candidate => candidate.id === itemId)
  if (current()?.summary && !item()) {
    await loadAllTurnItems(threadId, turnId, () => !signal.aborted && !item())
  }
  return item()
}
