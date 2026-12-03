import { useConversationStore } from '../../../stores/conversationStore'
import { useThreadStore } from '../../../stores/threadStore'
import type { ContextUsageSnapshotWire, ThreadConfigurationWire } from '../../../types/thread'
import { setCaseInsensitiveField } from '../composerModelConfiguration'

type ThreadReadResult = { thread?: { configuration?: ThreadConfigurationWire | null; contextUsage?: ContextUsageSnapshotWire | null } }

export async function setThreadAutoCompactWindow(threadId: string, tokens: number | null): Promise<void> {
  const { setActiveThread } = useThreadStore.getState()
  const previous = useThreadStore.getState().activeThread
  const read = (await window.api.appServer.sendRequest('thread/read', { threadId })) as ThreadReadResult
  const config = read.thread?.configuration && typeof read.thread.configuration === 'object'
    ? { ...(read.thread.configuration as Record<string, unknown>) }
    : {}
  setCaseInsensitiveField(config, 'autoCompactWindow', tokens)

  if (previous?.id === threadId) {
    setActiveThread({ ...previous, configuration: { ...(previous.configuration ?? {}), autoCompactWindow: tokens } })
  }
  try {
    await window.api.appServer.sendRequest('thread/config/update', { threadId, config })
  } catch (error) {
    if (previous?.id === threadId && useThreadStore.getState().activeThread?.id === threadId) setActiveThread(previous)
    throw error
  }

  const refreshed = (await window.api.appServer.sendRequest('thread/read', { threadId })) as ThreadReadResult
  if (useThreadStore.getState().activeThreadId === threadId && refreshed.thread?.contextUsage) {
    useConversationStore.getState().setContextUsage(refreshed.thread.contextUsage)
  }
}
