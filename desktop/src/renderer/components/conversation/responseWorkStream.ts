import type { ConversationItem, ConversationTurn } from '../../types/conversation'
import { isToolLikeItemType } from '../../types/conversation'
import { isSubAgentEndingNotice } from '../../utils/subAgentEndings'
import { startedServer } from '../../utils/startedServer'
import { threadTaskCardKind } from '../../utils/threadToolDisplay'
import { getTaskWake, type TaskWake } from './turnActivityModel'
import { collectPinnedIntermediateIndices } from './turnActivityTimeline'

export type ResponseStreamEntry =
  | { kind: 'item'; item: ConversationItem; turnId: string; turnRunning: boolean }
  | { kind: 'taskWake'; wake: TaskWake; notice: ConversationItem; turnId: string; opening?: true }
  | { kind: 'workLoader'; turn: ConversationTurn; turnId: string }

export interface TurnStreamSlice {
  turn: ConversationTurn
  items: ConversationItem[]
  turnRunning: boolean
  wakeMode?: 'opening' | 'continuation'
  includeWorkLoader: boolean
}

export function turnOmitsWork(turn: ConversationTurn): boolean {
  return turn.summary != null && turn.summary.itemCount > turn.items.length
}

export function buildResponseWorkEntries(slices: readonly TurnStreamSlice[]): ResponseStreamEntry[] {
  const entries: ResponseStreamEntry[] = []
  for (const slice of slices) {
    if (slice.wakeMode) {
      const rawWake = getTaskWake(slice.turn)
      const wake = slice.wakeMode === 'continuation' && rawWake?.message ? null : rawWake
      const wakeNotice = wake
        ? slice.turn.items.find((item) => item.type === 'userMessage')
        : undefined
      if (wake && wakeNotice) {
        if (slice.wakeMode === 'continuation' && wake.kind === 'subagent' && wake.taskId && wake.status) {
          entries.push({ kind: 'item', item: wakeNotice, turnId: slice.turn.id, turnRunning: false })
        } else {
          entries.push({
            kind: 'taskWake',
            wake,
            notice: wakeNotice,
            turnId: slice.turn.id,
            opening: slice.wakeMode === 'opening' || undefined
          })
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

export function collectPinnedIntermediateEntryIndices(
  entries: readonly ResponseStreamEntry[],
  showsServers: boolean,
  pinThreadTasks = true
): number[] {
  const itemIndices: number[] = []
  const items: ConversationItem[] = []
  entries.forEach((entry, index) => {
    if (entry.kind === 'item') {
      itemIndices.push(index)
      items.push(entry.item)
    }
  })
  const pinned = new Set(collectPinnedIntermediateIndices(items, items.length, pinThreadTasks))
  if (showsServers) items.forEach((item, index) => { if (startedServer(item)) pinned.add(index) })
  return [...pinned].sort((a, b) => a - b).map((itemIndex) => itemIndices[itemIndex])
}
