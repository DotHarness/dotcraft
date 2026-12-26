import type { ResponsePlacement } from '../components/conversation/responseRuns'
import type { ConversationTurn } from '../types/conversation'
import { getThreadConversation } from './conversationStore'
import { getThreadConnection, isThreadObservationCurrent } from './threadConnectionStore'
import { useThreadStore } from './threadStore'
import { useToolCallRevealStore } from './toolCallRevealStore'
import { useTurnItemsLoadStore } from './turnItemsLoadStore'

const HIGH_WATER_ITEMS = 1_000
const TARGET_ITEMS = 500

export function releaseOlderTurnDetails(
  threadId: string,
  turns: ConversationTurn[],
  firstMounted: number,
  responses: ReadonlyMap<string, ResponsePlacement>
): void {
  let size = 0
  for (const turn of turns) size += Math.max(1, turn.items.length)
  if (size <= HIGH_WATER_ITEMS) return

  const { activeThread: thread, activeThreadId } = useThreadStore.getState()
  const connection = getThreadConnection(threadId)
  const store = getThreadConversation(threadId)
  if (!store || activeThreadId !== threadId || thread?.id !== threadId || thread.ephemeral
    || !connection || !isThreadObservationCurrent(connection)) return
  const state = store.getState()
  if (state.turns !== turns || state.pendingApproval || state.pendingUserInput || state.genericApproval
    || useToolCallRevealStore.getState().request?.threadId === threadId) return

  const { statuses } = useTurnItemsLoadStore.getState()
  let trimmed: ConversationTurn[] | undefined
  for (let index = 0; index < firstMounted && size > TARGET_ITEMS; index++) {
    const turn = turns[index]
    const origin = turn.detailOrigin
    if (!origin || turn.status !== 'completed' || turn.summary || statuses[turn.id] || turn.id === state.activeTurnId) continue
    const placement = responses.get(turn.id)
    if (!placement || placement.absorbed || placement.leading.length) continue
    if (turn.items.some(item => item.status !== 'completed' || item.terminalRunning || item.executionStatus === 'inProgress'
      || item.approvalState === 'pending' || item.mcpAppResourceUri || item.toolUi
      || item.contentItems?.some(part => part.type === 'image'))) continue

    const items = turn.items.filter(item => origin.itemIds.has(item.id))
    if (items.length !== origin.itemIds.size || items.length === turn.items.length) continue
    trimmed ??= turns.slice()
    trimmed[index] = { ...turn, items, summary: { itemCount: origin.itemCount } }
    size -= turn.items.length - items.length
  }
  if (trimmed) store.setState({ turns: trimmed })
}
