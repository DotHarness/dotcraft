import type { ConversationItem, QueuedTurnInput } from '../types/conversation'

const CUSTOM_TASK_TRIGGER_PREFIX = 'task:'

export function isCustomBackgroundTaskTriggerKind(
  triggerKind: string | undefined
): triggerKind is `task:${string}` {
  return typeof triggerKind === 'string' && triggerKind.startsWith(CUSTOM_TASK_TRIGGER_PREFIX) && triggerKind.length > CUSTOM_TASK_TRIGGER_PREFIX.length
}

export function customBackgroundTaskKind(triggerKind: string | undefined): string | null {
  return isCustomBackgroundTaskTriggerKind(triggerKind)
    ? triggerKind.slice(CUSTOM_TASK_TRIGGER_PREFIX.length)
    : null
}

/** Notifications that a background command, subagent, workflow, plugin task, or reported chat ended are for the model only. */
export function isBackgroundTaskNotice(input: Pick<ConversationItem, 'triggerKind' | 'triggerStatus'>): boolean {
  return input.triggerKind === 'terminal' || input.triggerKind === 'subagent'
    || ((input.triggerKind === 'workflow' || input.triggerKind === 'thread'
      || isCustomBackgroundTaskTriggerKind(input.triggerKind)) && !!input.triggerStatus)
}

export function isMidTurnTaskNotice(item: ConversationItem): boolean {
  return item.type === 'userMessage' && item.deliveryMode === 'guidance' && isBackgroundTaskNotice(item)
}

export function isSubAgentMailbox(input: Pick<ConversationItem, 'deliveryMode' | 'triggerKind'>): boolean {
  return input.deliveryMode === 'subagentMailbox' || input.triggerKind === 'subagentMailbox'
}

export function isVisibleUserMessage(item: ConversationItem): boolean {
  return item.deliveryMode !== 'guidance' && isTranscriptUserMessage(item)
}

export function isTranscriptUserMessage(item: ConversationItem): boolean {
  return (
    item.type === 'userMessage' &&
    item.triggerKind !== 'kickoff' &&
    !isSubAgentMailbox(item) &&
    !isBackgroundTaskNotice(item)
  )
}

export function isVisibleQueuedInput(item: QueuedTurnInput): boolean {
  return item.triggerKind !== 'kickoff' && !isBackgroundTaskNotice(item)
}

/** Applies a new order of the visible queued inputs while hidden inputs keep their positions. */
export function mergeVisibleQueueOrder(queue: readonly QueuedTurnInput[], visibleOrder: readonly string[]): string[] {
  const reordered = [...visibleOrder]
  return queue.map((item) => (isVisibleQueuedInput(item) ? reordered.shift() ?? item.id : item.id))
}
