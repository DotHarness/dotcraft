import { useConversationStore } from '../stores/conversationStore'
import { useThreadStore } from '../stores/threadStore'
import type { ContextUsageSnapshotWire } from '../types/thread'

export async function refreshThreadContextUsage(threadId: string): Promise<void> {
  const read = (await window.api.appServer.sendRequest('thread/read', { threadId })) as {
    thread?: { contextUsage?: ContextUsageSnapshotWire | null }
  }
  if (useThreadStore.getState().activeThreadId === threadId && read.thread?.contextUsage) {
    useConversationStore.getState().setContextUsage(read.thread.contextUsage)
  }
}
