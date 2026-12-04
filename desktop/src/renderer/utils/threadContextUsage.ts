import { getThreadConversation, useConversationStore } from '../stores/conversationStore'
import { useThreadStore } from '../stores/threadStore'
import type { ContextUsageSnapshotWire } from '../types/thread'

let autoCompactDefaultVersion = 0
const pendingAutoCompactRefreshThreads = new Set<string>()

export function getAutoCompactDefaultVersion(): number {
  return autoCompactDefaultVersion
}

export function noteAutoCompactDefaultChanged(): void {
  autoCompactDefaultVersion += 1
}

export function notePendingAutoCompactRefresh(threadId: string): void {
  pendingAutoCompactRefreshThreads.add(threadId)
}

export async function refreshPendingThreadContextUsage(threadId: string): Promise<void> {
  if (!pendingAutoCompactRefreshThreads.delete(threadId)) return
  await refreshThreadContextUsage(threadId)
}

export async function refreshThreadContextUsage(
  threadId: string,
  connection?: { connectionKey: string; connectionId: string }
): Promise<void> {
  const read = (connection
    ? await window.api.appServer.sendConnectionRequest(
      connection.connectionKey, 'thread/read', { threadId }, undefined, { connectionId: connection.connectionId }
    )
    : await window.api.appServer.sendRequest('thread/read', { threadId })) as {
    thread?: { contextUsage?: ContextUsageSnapshotWire | null }
  }
  if (!read.thread?.contextUsage) return
  const conversation = getThreadConversation(threadId)?.getState()
    ?? (useThreadStore.getState().activeThreadId === threadId ? useConversationStore.getState() : null)
  conversation?.setContextUsage(read.thread.contextUsage)
}
