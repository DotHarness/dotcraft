import { useEffect, useRef } from 'react'
import { placeResponses } from '../components/conversation/responseRuns'
import { beginTurnReveal, waitForRevealTarget } from '../components/conversation/turnNavigation/turnReveal'
import { getThreadConversation, useConversationStore } from '../stores/conversationStore'
import { activeFindMatch, useFindStore } from '../stores/findStore'
import { useThreadHistoryStore } from '../stores/threadHistoryStore'
import { useTurnActivityDisclosureStore } from '../stores/turnActivityDisclosureStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import type { ConversationTurn } from '../types/conversation'
import { isEmptyCompletedTurn } from '../utils/turnPresentation'
import { isVisibleUserMessage } from '../utils/visibleUserMessage'
import { conversationBlocks, messageRanges } from './conversationBlocks'
import { loadFindMessage, useConversationHistorySearch } from './conversationHistory'
import { isResponseItem, messageSegments } from './conversationUnits'
import { collectTextNodes, revealRange } from './decorate'
import type { FindMatch, FindSurface } from './types'
import { useFindSurface } from './useFindSurface'

export interface ConversationFindSurfaceProps {
  threadId: string | null
  getContainer: () => HTMLElement | null
  contentKey: string | number
  turns?: readonly ConversationTurn[]
  visibleTurns?: readonly ConversationTurn[]
  activeTurnId?: string | null
  streamingMessage?: string
  revealTurn?: (turnId: string, signal?: AbortSignal, response?: boolean) => Promise<HTMLElement | null>
}

function expandResponse(threadId: string, turnId: string, turns: readonly ConversationTurn[]): void {
  const { turnDiffs, workspacePath } = useConversationStore.getState()
  const gaps = new Set(useThreadHistoryStore.getState().gaps.map(gap => gap.followingTurnId))
  const placements = placeResponses(turns, {
    shown: turn => !isEmptyCompletedTurn(turn, !!turnDiffs.get(turn.id)?.files.length) || turn.items.some(isVisibleUserMessage),
    separated: turn => gaps.has(turn.id)
  })
  const project = useWorkspaceProjectsStore.getState().foregroundProjectId || workspacePath
  for (const [id, { leading, absorbed }] of placements) {
    if (absorbed || (id !== turnId && !leading.some(turn => turn.id === turnId))) continue
    const key = JSON.stringify([project, threadId, leading[0]?.id ?? id])
    useTurnActivityDisclosureStore.getState().setExpanded(key, true)
    break
  }
}

export function ConversationFindSurface({
  threadId, getContainer, contentKey, turns, visibleTurns = turns, activeTurnId, streamingMessage, revealTurn
}: ConversationFindSurfaceProps): null {
  const mergeHistory = useConversationHistorySearch(threadId, turns)
  const pending = useRef<AbortController | null>(null)
  const generation = useThreadHistoryStore(state => state.generation)
  useEffect(() => () => pending.current?.abort(), [threadId, generation])
  useEffect(() => { useFindStore.getState().refresh() }, [turns, generation])

  const getSegments: FindSurface['getSegments'] = query => {
    if (turns && visibleTurns) {
      const { activeItemId } = useConversationStore.getState()
      return mergeHistory(query, messageSegments(visibleTurns, activeTurnId, activeItemId, streamingMessage))
    }
    const container = getContainer()
    if (!container) return []
    return [...conversationBlocks(container)].flatMap(([key, blocks]) =>
      blocks.map(block => ({ key, text: collectTextNodes(block).map(node => node.data).join('') })))
  }

  const reveal = (match: FindMatch): (() => void) | void => {
    const container = getContainer()
    if (!container || !threadId) return
    const controller = beginTurnReveal(container)
    pending.current = controller
    const { signal } = controller
    const query = useFindStore.getState().searchedQuery
    const blocks = () => conversationBlocks(container).get(match.segmentKey)
    const navigate = async (): Promise<void> => {
      const message = match.message
      if (message && revealTurn && !blocks()) {
        const { turnId, itemId, turnCursor } = message
        const item = turnCursor
          ? await loadFindMessage(threadId, message, signal)
          : turns?.find(turn => turn.id === turnId)?.items.find(candidate => candidate.id === itemId)
        if (!item || signal.aborted) return
        if (turnCursor) {
          await new Promise<number>(requestAnimationFrame)
          if (signal.aborted) return
          useFindStore.getState().searchNow()
          if (activeFindMatch(useFindStore.getState())?.id !== match.id) return
        }
        const response = isResponseItem(item)
        if (!response && !isVisibleUserMessage(item)) return
        const row = await revealTurn(turnId, signal, response)
        if (!row || signal.aborted) return
        if (response && !blocks()) {
          expandResponse(threadId, turnId, getThreadConversation(threadId)?.getState().turns ?? turns!)
        }
      }
      await waitForRevealTarget(container, signal, () => {
        const parts = blocks()
        if (!parts) return
        const range = messageRanges(parts, query)[match.occurrence]
        if (range) {
          revealRange(range)
          return parts[0]
        }
      })
    }
    void navigate().catch(() => undefined)
    return () => controller.abort()
  }

  useFindSurface({
    id: threadId === null ? undefined : `conversation:${threadId}`,
    domain: 'conversation',
    priority: 10,
    getSegments,
    getContainer,
    reveal,
    contentKey
  })
  return null
}
