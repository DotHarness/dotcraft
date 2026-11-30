import { isSilentReplyToken } from '../../shared/ownedThreads'
import type { ConversationTurn } from '../types/conversation'
import { isMidTurnSubAgentEnding } from './subAgentEndings'
import { isBackgroundTaskNotice, isVisibleUserMessage } from './visibleUserMessage'

export function hasTurnResponseContent(turn: ConversationTurn, hasFileChanges = false): boolean {
  if (hasFileChanges || turn.error || (turn.summary != null && turn.summary.itemCount > turn.items.length)) return true
  return turn.items.some((item) => {
    switch (item.type) {
      case 'agentMessage': return Boolean(item.text?.trim())
      case 'reasoningContent': return Boolean(item.reasoning?.trim())
      case 'userMessage':
        return isMidTurnSubAgentEnding(item)
          || (item.deliveryMode === 'guidance' && !isBackgroundTaskNotice(item))
      default: return true
    }
  })
}

export function isEmptyCompletedTurn(turn: ConversationTurn, hasFileChanges = false): boolean {
  return turn.status === 'completed' && !hasTurnResponseContent(turn, hasFileChanges)
}

export function isSilentCheckInTurn(turn: ConversationTurn, silentReplyToken: string): boolean {
  if (turn.status !== 'completed' || turn.items.some(isVisibleUserMessage)) return false
  const replies = turn.items.filter((item) => item.type === 'agentMessage' && item.text?.trim())
  return replies.length > 0
    && !replies.some((item) => item.deliveryMode === 'async')
    && isSilentReplyToken(replies[replies.length - 1].text, silentReplyToken)
}
