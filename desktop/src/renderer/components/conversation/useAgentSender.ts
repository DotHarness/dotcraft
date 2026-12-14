import { DESKTOP_TURN_TRIGGERS } from '../../../shared/turnTriggers'
import { useOwnedThreadsStore } from '../../stores/ownedThreadsStore'
import { useThreadStore } from '../../stores/threadStore'
import type { ConversationTurn } from '../../types/conversation'

const AGENT_TRIGGERS: ReadonlySet<string> = new Set([
  DESKTOP_TURN_TRIGGERS.agentCreateThread,
  DESKTOP_TURN_TRIGGERS.agentSendMessage
])

export interface AgentSender {
  refId: string
  label?: string
}

export function agentSenderThreadId(turn: Pick<ConversationTurn, 'turnTrigger' | 'parentThreadId'>): string | null {
  return turn.parentThreadId && turn.turnTrigger && AGENT_TRIGGERS.has(turn.turnTrigger) ? turn.parentThreadId : null
}

export function useAgentSender(turn: Pick<ConversationTurn, 'turnTrigger' | 'parentThreadId'>): AgentSender | null {
  const refId = agentSenderThreadId(turn)
  const owned = useOwnedThreadsStore((s) => refId ? s.records.find((record) => record.threadId === refId)?.title : undefined)
  const listed = useThreadStore((s) => refId ? s.threadList.find((thread) => thread.id === refId)?.displayName : undefined)
  if (!refId) return null
  const label = owned?.trim() || listed?.trim()
  return label ? { refId, label } : { refId }
}
