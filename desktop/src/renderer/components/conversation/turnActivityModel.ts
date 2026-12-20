import { parsePullRequestEvent } from '../../../shared/pullRequestEvent'
import type { ConversationItem, ConversationTurn } from '../../types/conversation'
import { isBackgroundTaskNotice, isCustomBackgroundTaskTriggerKind, isSubAgentMailbox } from '../../utils/visibleUserMessage'

export type TurnActivityStatus = 'working' | 'worked' | 'stopped'

const FOLLOWS_REPLY = new Set<ConversationItem['type']>(['userMessage', 'systemNotice'])

export function getTurnActivityState(turn: ConversationTurn, items: ConversationItem[], isRunning: boolean) {
  let finalIndex = -1
  if (turn.status !== 'failed') {
    const completed = !isRunning && turn.status === 'completed'
    for (let index = items.length - 1; index >= 0; index--) {
      const item = items[index]
      if (item.type === 'agentMessage' && (item.phase === 'final' || (completed && item.phase == null))) {
        finalIndex = index
        break
      }
      if (completed && !FOLLOWS_REPLY.has(item.type)) break
    }
  }
  const status: TurnActivityStatus | null = turn.status === 'cancelled' ? 'stopped'
    : finalIndex >= 0 || turn.status === 'completed' ? 'worked'
      : isRunning ? 'working' : null
  const finalStartedAt = finalIndex >= 0 ? items[finalIndex].createdAt : undefined
  return {
    status,
    finalIndex,
    completedAt: status === 'worked' ? finalStartedAt ?? turn.completedAt : turn.completedAt
  }
}

/** Trailing unphased assistant message while a turn still runs, so direct streaming text is not treated as foldable work. */
export function getProvisionalReplyIndex(items: readonly ConversationItem[]): number {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]
    if (item.type === 'agentMessage') return item.phase == null ? index : -1
    if (!FOLLOWS_REPLY.has(item.type)) return -1
  }
  return -1
}

export type TaskWakeKind = 'terminal' | 'subagent' | 'workflow' | 'thread' | 'pullRequest' | `task:${string}`

export interface TaskWake {
  kind: TaskWakeKind
  label: string
  status?: string
  taskId?: string
  displayText?: string
  /** A subagent message rather than an ending: it names its sender on a boundary but adds no line inside a response. */
  message?: true
}

export function getTaskWake(turn: ConversationTurn): TaskWake | null {
  const input = turn.items.find((item) => item.type === 'userMessage')
  if (!input || input.deliveryMode === 'guidance') return null
  if (isSubAgentMailbox(input)) {
    return { kind: 'subagent', label: input.triggerLabel?.trim() ?? '', taskId: input.triggerRefId, message: true }
  }
  if (input.triggerKind === 'kickoff') {
    const event = parsePullRequestEvent(input.text)
    if (event) return { kind: 'pullRequest', label: event.label, taskId: event.url }
    return null
  }
  if (!isBackgroundTaskNotice(input)) return null
  const wake: TaskWake = {
    kind: input.triggerKind as TaskWakeKind,
    label: input.triggerLabel?.trim() ?? '',
    status: input.triggerStatus,
    taskId: input.triggerRefId
  }
  if (isCustomBackgroundTaskTriggerKind(input.triggerKind) && input.text?.trim()) {
    wake.displayText = input.text.trim()
  }
  return wake
}

export function getActivityElapsedMs(startedAt: string | undefined, endedAt: string | undefined): number | undefined {
  if (!startedAt || !endedAt) return undefined
  const elapsed = Date.parse(endedAt) - Date.parse(startedAt)
  return Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : undefined
}
