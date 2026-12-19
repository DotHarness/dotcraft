import type { SessionThread, ThreadRuntimeState } from '@dotcraft/sdk/contracts'
import type { QueuedTurnInput } from '../types/conversation'
import { contextUsageAfterEvent } from './contextUsage'
import { reconcileCanonicalSubmissions } from './optimisticSubmissions'
import type { SideChat } from './sideChatStore'
import { applyTranscriptEvent, isTerminalTurnEvent } from './subAgentTranscriptEvents'

function queueStatus(runtime?: ThreadRuntimeState) {
  return { compacting: runtime?.maintenanceKind === 'compacting', queuePaused: runtime?.queuePaused }
}

export function restoredSideChatQueue(thread: SessionThread) {
  return {
    ...queueStatus(thread.runtime),
    queuedInputs: (thread.queuedInputs ?? []) as QueuedTurnInput[]
  }
}

export function applySideChatEvent(
  chat: SideChat,
  method: string,
  params: Record<string, unknown>,
  isVisible: (chat: SideChat) => boolean
): SideChat {
  switch (method) {
    case 'thread/queue/updated':
      return { ...chat, queuedInputs: (params.queuedInputs ?? []) as QueuedTurnInput[] }
    case 'thread/status/changed':
      return { ...chat, ...queueStatus(params.runtime as ThreadRuntimeState) }
    case 'item/approval/resolved': {
      const requestId = typeof params.requestId === 'string' ? params.requestId : null
      return {
        ...chat,
        pendingApprovals: chat.pendingApprovals.filter((approval) => requestId != null && approval.requestId !== requestId)
      }
    }
    case 'item/tool/requestUserInput/resolved':
      return { ...chat, pendingUserInput: null }
  }

  const next = applyTranscriptEvent(chat, method, params)
  if (!next) {
    const contextUsage = contextUsageAfterEvent(chat.contextUsage, method, params)
    return contextUsage === chat.contextUsage ? chat : { ...chat, contextUsage }
  }
  const updated = {
    ...chat,
    ...reconcileCanonicalSubmissions(next.turns, chat.queuedInputs ?? []),
    live: next.live
  }
  if (!isTerminalTurnEvent(method)) return updated
  return {
    ...updated,
    interruptingTurnId: null,
    pendingApprovals: [],
    pendingUserInput: null,
    unread: chat.unread || !isVisible(chat)
  }
}
