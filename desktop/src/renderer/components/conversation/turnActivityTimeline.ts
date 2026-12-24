import type { ConversationItem } from '../../types/conversation'
import { isToolLikeItemType } from '../../types/conversation'
import { isMcpAppCandidate } from '../../utils/mcpAppCandidate'
import { threadTaskCardKind } from '../../utils/threadToolDisplay'
import { isMidTurnTaskNotice } from '../../utils/visibleUserMessage'
import { resolveDesktopPluginToolRenderer } from '../../plugins/desktopPluginRegistry'
import { resolveCoreToolRenderPlan } from '../../utils/toolRendererRegistry'
import { parseWorkflowLaunch } from '../workflow/WorkflowToolCard'

export type ActivityTimelineEntry<T extends { key: string }> =
  | { kind: 'fold'; key: string; nodes: T[] }
  | { kind: 'pinned'; node: T }

export function resolveCoreFallbackPlan(item: ConversationItem) {
  const presentationId = item.presentation?.presentationId
  return presentationId && resolveDesktopPluginToolRenderer(presentationId)
    ? null
    : resolveCoreToolRenderPlan(item)
}

export function isGuidanceUserMessage(item: ConversationItem): boolean {
  return item.type === 'userMessage' && item.deliveryMode === 'guidance' && !isMidTurnTaskNotice(item)
}

export function collectGuidanceUserIndices(items: ConversationItem[]): number[] {
  const indices: number[] = []
  items.forEach((item, index) => {
    if (isGuidanceUserMessage(item)) indices.push(index)
  })
  return indices
}

export function collectPinnedIntermediateIndices(items: ConversationItem[], beforeIndex: number): number[] {
  const indices = new Set(collectGuidanceUserIndices(items.slice(0, beforeIndex)))
  for (let i = 0; i < beforeIndex; i++) {
    const notice = items[i].systemNotice
    if (notice?.kind !== 'compacted' || notice.trigger !== 'auto') continue
    if (notice.reason === 'idle' || notice.reason === 'cacheExpired') indices.add(i)
  }
  const planIndex = findLastPinnedCoreRendererIndexBefore(items, beforeIndex)
  if (planIndex >= 0) indices.add(planIndex)
  const cardIndex = findLastInteractiveCardIndexBefore(items, beforeIndex)
  if (cardIndex >= 0) indices.add(cardIndex)
  const imageIndex = findLastImageGenerationIndexBefore(items, beforeIndex)
  if (imageIndex >= 0) indices.add(imageIndex)
  const workflowIndex = findLastSuccessfulWorkflowIndexBefore(items, beforeIndex)
  if (workflowIndex >= 0) indices.add(workflowIndex)
  const taskCardIndex = findFirstThreadTaskIndexBefore(items, beforeIndex)
  if (taskCardIndex >= 0) indices.add(taskCardIndex)
  return Array.from(indices).sort((a, b) => a - b)
}

export function buildActivityTimeline<TItem, T extends { key: string }>(
  items: readonly TItem[],
  pinnedIndices: number[],
  renderSequence: (items: TItem[]) => T[]
): ActivityTimelineEntry<T>[] {
  const entries: ActivityTimelineEntry<T>[] = []
  let segmentStart = 0
  for (const pinnedIndex of pinnedIndices) {
    const segmentNodes = renderSequence(items.slice(segmentStart, pinnedIndex))
    if (segmentNodes.length > 0) {
      entries.push({ kind: 'fold', key: `fold-${segmentNodes[0].key}`, nodes: segmentNodes })
    }
    for (const pinnedNode of renderSequence([items[pinnedIndex]])) {
      entries.push({ kind: 'pinned', node: pinnedNode })
    }
    segmentStart = pinnedIndex + 1
  }
  const trailingNodes = renderSequence(items.slice(segmentStart))
  if (trailingNodes.length > 0) {
    entries.push({ kind: 'fold', key: `fold-${trailingNodes[0].key}`, nodes: trailingNodes })
  }
  return entries
}

function findLastPinnedCoreRendererIndexBefore(items: ConversationItem[], beforeIndex: number): number {
  for (let i = beforeIndex - 1; i >= 0; i--) {
    const item = items[i]
    const isToolCall = isToolLikeItemType(item.type)
    if (
      isToolCall
      && resolveCoreFallbackPlan(item)?.placement === 'pin-last-per-turn'
      && item.status === 'completed'
      && item.success !== false
    ) {
      return i
    }
  }
  return -1
}

function isInteractiveCardItem(item: ConversationItem): boolean {
  return isToolLikeItemType(item.type)
    && item.status === 'completed'
    && isMcpAppCandidate(item)
}

function findLastInteractiveCardIndexBefore(items: ConversationItem[], beforeIndex: number): number {
  for (let i = beforeIndex - 1; i >= 0; i--) {
    if (isInteractiveCardItem(items[i])) return i
  }
  return -1
}

function isCompletedImageGenerationResult(item: ConversationItem): boolean {
  const status = item.imageGenerationStatus ?? (item.status === 'completed' ? 'completed' : undefined)
  return item.type === 'imageGeneration'
    && status === 'completed'
    && ((item.result ?? '').trim().length > 0 || item.imageRef !== undefined)
}

function findLastImageGenerationIndexBefore(items: ConversationItem[], beforeIndex: number): number {
  for (let i = beforeIndex - 1; i >= 0; i--) {
    if (isCompletedImageGenerationResult(items[i])) return i
  }
  return -1
}

function findFirstThreadTaskIndexBefore(items: ConversationItem[], beforeIndex: number): number {
  return items.slice(0, beforeIndex).findIndex((item) => threadTaskCardKind(item) != null)
}

function isSuccessfulWorkflowLaunchItem(item: ConversationItem): boolean {
  return isToolLikeItemType(item.type)
    && item.status === 'completed'
    && item.success !== false
    && parseWorkflowLaunch(item.toolName ?? '', item.result) != null
}

function findLastSuccessfulWorkflowIndexBefore(
  items: ConversationItem[],
  beforeIndex: number
): number {
  for (let index = beforeIndex - 1; index >= 0; index--) {
    if (isSuccessfulWorkflowLaunchItem(items[index])) return index
  }
  return -1
}
