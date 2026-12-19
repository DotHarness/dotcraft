import type { SessionItem } from '@dotcraft/sdk/contracts'
import { getThreadConversation, useConversationStore, type AgentPlan } from '../../../stores/conversationStore'
import { getThreadHistory } from '../../../stores/threadHistoryStore'
import { useThreadStore } from '../../../stores/threadStore'
import type { ConversationItem } from '../../../types/conversation'
import { isSourceItemType, type SummaryItem } from './sources'

export interface LocalCommandExecution {
  readonly turnId: string
  readonly item: Pick<SessionItem, 'type' | 'payload' | 'turnId'>
}

export interface LocalTruncatedTurn {
  readonly id: string
  readonly loadedIds: ReadonlySet<string>
}

export interface LocalConversationSeed {
  readonly historyHeadLoaded: boolean
  readonly plan: AgentPlan | null
  readonly items: readonly SummaryItem[]
  readonly commandExecutions: readonly LocalCommandExecution[]
  readonly truncatedTurns: readonly LocalTruncatedTurn[]
}

function toSummaryPayload(item: ConversationItem): Record<string, unknown> {
  switch (item.type) {
    case 'userMessage':
      return {
        ...(item.triggerKind ? { triggerKind: item.triggerKind } : {}),
        ...(item.deliveryMode ? { deliveryMode: item.deliveryMode } : {}),
        ...(item.nativeInputParts ? { nativeInputParts: item.nativeInputParts } : {}),
        ...(item.images ? { images: item.images } : {})
      }
    case 'toolCall':
      return {
        ...(item.toolCallId ? { callId: item.toolCallId } : {}),
        ...(item.toolName ? { toolName: item.toolName } : {}),
        ...(item.source ? { source: item.source } : {}),
        ...(item.presentation ? { presentation: item.presentation } : {}),
        ...(item.arguments !== undefined ? { arguments: item.arguments } : {}),
        ...(item.executionStatus ? { status: item.executionStatus } : {}),
        ...(item.success !== undefined ? { success: item.success } : {})
      }
    case 'toolResult':
      return {
        ...(item.toolCallId ? { callId: item.toolCallId } : {}),
        ...(item.source ? { source: item.source } : {}),
        ...(item.presentation ? { presentation: item.presentation } : {}),
        ...(item.result !== undefined ? { result: item.result } : {}),
        ...(item.success !== undefined ? { success: item.success } : {}),
        ...(item.contentItems ? { contentItems: item.contentItems } : {}),
        ...(item.structuredResult !== undefined ? { structuredContent: item.structuredResult } : {}),
        ...(item.errorMessage ? { errorMessage: item.errorMessage } : {})
      }
    case 'mcpToolCall':
      return {
        ...(item.toolCallId ? { callId: item.toolCallId } : {}),
        ...(item.mcpServer ? { server: item.mcpServer } : {}),
        ...(item.source ? { source: item.source } : {}),
        ...(item.toolName ? { toolName: item.toolName } : {}),
        ...(item.arguments !== undefined ? { arguments: item.arguments } : {}),
        ...(item.contentItems ? { content: item.contentItems } : {}),
        ...(item.structuredResult !== undefined ? { structuredContent: item.structuredResult } : {}),
        ...(item.result !== undefined ? { result: item.result } : {}),
        ...(item.errorMessage ? { errorMessage: item.errorMessage } : {}),
        ...(item.executionStatus ? { status: item.executionStatus } : {}),
        ...(item.success !== undefined ? { success: item.success } : {})
      }
    case 'webSearch':
      return {
        ...(item.webSearch?.action ? { action: item.webSearch.action } : {}),
        ...(item.webSearch?.query ? { query: item.webSearch.query } : {}),
        ...(item.webSearch?.results ? { results: item.webSearch.results } : {})
      }
    default:
      return {}
  }
}

export function conversationItemToSummaryItem(item: ConversationItem, turnId: string): SummaryItem | null {
  if (!item.id || !turnId || !isSourceItemType(item.type)) return null
  return {
    id: item.id,
    turnId,
    type: item.type,
    createdAt: item.completedAt ?? item.createdAt ?? '',
    status: item.status,
    payload: toSummaryPayload(item)
  }
}

export function readLocalConversationSeed(threadId: string): LocalConversationSeed {
  const scoped = getThreadConversation(threadId)
  const threads = useThreadStore.getState()
  const conversation = scoped
    ? scoped.getState()
    : threads.activeThreadId === threadId
      ? useConversationStore.getState()
      : null
  const activePlan = threads.activeThread?.id === threadId ? threads.activeThread.plan ?? null : null
  const historyHeadLoaded = Boolean(scoped && getThreadHistory(threadId)?.getState().headLoaded)

  const items: SummaryItem[] = []
  const commandExecutions: LocalCommandExecution[] = []
  const truncatedTurns: LocalTruncatedTurn[] = []

  for (const turn of conversation?.turns ?? []) {
    if (turn.summary != null && turn.summary.itemCount > turn.items.length) {
      truncatedTurns.push({
        id: turn.id,
        loadedIds: new Set(turn.items.map((item) => item.id))
      })
    }
    for (const item of turn.items) {
      if (item.type === 'commandExecution' && item.toolCallId) {
        commandExecutions.push({
          turnId: turn.id,
          item: {
            type: 'commandExecution',
            turnId: turn.id,
            payload: {
              callId: item.toolCallId,
              ...(item.terminalSessionId ? { sessionId: item.terminalSessionId } : {}),
              ...(item.executionStatus ? { status: item.executionStatus } : {})
            }
          }
        })
      }
      const summaryItem = conversationItemToSummaryItem(item, turn.id)
      if (summaryItem) items.push(summaryItem)
    }
  }

  return {
    historyHeadLoaded,
    plan: conversation?.plan ?? activePlan,
    items,
    commandExecutions,
    truncatedTurns
  }
}
