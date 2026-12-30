import { createContext, useContext } from 'react'
import { useConversationStore } from '../../stores/conversationStore'
import { useSubAgentTranscriptStore } from '../../stores/subAgentTranscriptStore'
import type { ConversationItem } from '../../types/conversation'
import type { FileDiff } from '../../types/toolCall'
import { isFileWriteKind, resolveToolKind } from '../../utils/toolKind'

const NO_DIFFS: ReadonlyMap<string, FileDiff> = new Map()

export const TranscriptThreadContext = createContext<string | null>(null)

export function useTranscriptItemDiff(itemId: string, enabled: boolean): FileDiff | undefined {
  const childThreadId = useContext(TranscriptThreadContext)
  const conversationDiff = useConversationStore((s) =>
    enabled && childThreadId == null ? s.itemDiffs.get(itemId) : undefined
  )
  const transcriptDiff = useSubAgentTranscriptStore((s) =>
    enabled && childThreadId != null ? s.transcripts.get(childThreadId)?.itemDiffs.get(itemId) : undefined
  )
  return childThreadId == null ? conversationDiff : transcriptDiff
}

export function useTranscriptTurnHasFileChanges(turnId: string): boolean {
  const childThreadId = useContext(TranscriptThreadContext)
  const conversationHasChanges = useConversationStore((s) =>
    childThreadId == null && (s.turnDiffs.get(turnId)?.files.length ?? 0) > 0
  )
  const transcriptHasChanges = useSubAgentTranscriptStore((s) =>
    childThreadId != null && (s.transcripts.get(childThreadId)?.turnDiffs.get(turnId)?.files.length ?? 0) > 0
  )
  return childThreadId == null ? conversationHasChanges : transcriptHasChanges
}

export function useTranscriptItemDiffs(): ReadonlyMap<string, FileDiff> {
  const childThreadId = useContext(TranscriptThreadContext)
  const conversationDiffs = useConversationStore((s) => s.itemDiffs)
  const transcriptDiffs = useSubAgentTranscriptStore((s) =>
    childThreadId == null ? undefined : s.transcripts.get(childThreadId)?.itemDiffs
  )
  return childThreadId == null ? conversationDiffs : transcriptDiffs ?? NO_DIFFS
}

function writeDiffsSignature(
  writeIds: readonly string[],
  diffs: ReadonlyMap<string, FileDiff> | undefined
): string {
  if (!diffs || diffs.size === 0) return ''
  let key = ''
  for (const id of writeIds) {
    const diff = diffs.get(id)
    if (diff) key += `${id}\0${diff.filePath}\0${diff.isNewFile ? 1 : 0}\n`
  }
  return key
}

export function useTranscriptWriteItemDiffs(items: readonly ConversationItem[]): ReadonlyMap<string, FileDiff> {
  const childThreadId = useContext(TranscriptThreadContext)
  const writeIds: string[] = []
  for (const item of items) {
    if (isFileWriteKind(resolveToolKind(item))) writeIds.push(item.id)
  }
  const hasWrites = writeIds.length > 0
  useConversationStore((s) =>
    hasWrites && childThreadId == null ? writeDiffsSignature(writeIds, s.itemDiffs) : ''
  )
  useSubAgentTranscriptStore((s) =>
    hasWrites && childThreadId != null
      ? writeDiffsSignature(writeIds, s.transcripts.get(childThreadId)?.itemDiffs)
      : ''
  )
  if (!hasWrites) return NO_DIFFS
  return childThreadId == null
    ? useConversationStore.getState().itemDiffs
    : useSubAgentTranscriptStore.getState().transcripts.get(childThreadId)?.itemDiffs ?? NO_DIFFS
}

export function useTranscriptWorkspacePath(): string {
  const childThreadId = useContext(TranscriptThreadContext)
  const conversationPath = useConversationStore((s) => s.workspacePath)
  const transcriptPath = useSubAgentTranscriptStore((s) =>
    childThreadId == null ? '' : s.transcripts.get(childThreadId)?.workspacePath ?? ''
  )
  return transcriptPath || conversationPath
}
