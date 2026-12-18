import type { ConversationItem, ConversationTurn } from '../../types/conversation'
import { isToolLikeItemType } from '../../types/conversation'
import { isSubAgentEndingNotice } from '../../utils/subAgentEndings'
import { threadTaskCardKind } from '../../utils/threadToolDisplay'
import { getTaskWake, type TaskWake } from './turnActivityModel'
import { collectPinnedIntermediateIndices } from './turnActivityTimeline'

export type ResponseStreamEntry =
  | { kind: 'item'; item: ConversationItem; turnId: string; turnRunning: boolean }
  | { kind: 'taskWake'; wake: TaskWake; notice: ConversationItem; turnId: string }
  | { kind: 'workLoader'; turn: ConversationTurn; turnId: string }

export interface TurnStreamSlice {
  turn: ConversationTurn
  items: ConversationItem[]
  turnRunning: boolean
  includeContinuationWake: boolean
  includeWorkLoader: boolean
}

export function turnOmitsWork(turn: ConversationTurn): boolean {
  return turn.summary != null && turn.summary.itemCount > turn.items.length
}

export function buildResponseWorkEntries(slices: readonly TurnStreamSlice[]): ResponseStreamEntry[] {
  const entries: ResponseStreamEntry[] = []
  for (const slice of slices) {
    if (slice.includeContinuationWake) {
      const wake = getTaskWake(slice.turn)
      const continuationWake = wake?.message ? null : wake
      const wakeNotice = continuationWake
        ? slice.turn.items.find((item) => item.type === 'userMessage')
        : undefined
      if (continuationWake && wakeNotice) {
        if (continuationWake.kind === 'subagent' && continuationWake.taskId && continuationWake.status) {
          entries.push({ kind: 'item', item: wakeNotice, turnId: slice.turn.id, turnRunning: false })
        } else {
          entries.push({ kind: 'taskWake', wake: continuationWake, notice: wakeNotice, turnId: slice.turn.id })
        }
      }
    }

    for (const item of slice.items) {
      entries.push({ kind: 'item', item, turnId: slice.turn.id, turnRunning: slice.turnRunning })
    }

    if (slice.includeWorkLoader && turnOmitsWork(slice.turn)) {
      entries.push({ kind: 'workLoader', turn: slice.turn, turnId: slice.turn.id })
    }
  }
  return entries
}

export function isStreamToolRunItem(item: ConversationItem): boolean {
  return (isToolLikeItemType(item.type) || item.type === 'webSearch' || item.type === 'reasoningContent' || isSubAgentEndingNotice(item))
    && threadTaskCardKind(item) == null
}

export function collectPinnedIntermediateEntryIndices(entries: readonly ResponseStreamEntry[]): number[] {
  const itemIndices: number[] = []
  const items: ConversationItem[] = []
  entries.forEach((entry, index) => {
    if (entry.kind === 'item') {
      itemIndices.push(index)
      items.push(entry.item)
    }
  })
  return collectPinnedIntermediateIndices(items, items.length).map((itemIndex) => itemIndices[itemIndex])
}
