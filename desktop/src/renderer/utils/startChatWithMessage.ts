import type { ThreadConfiguration } from '@dotcraft/sdk/contracts'
import { useThreadStore } from '../stores/threadStore'
import { useUIStore } from '../stores/uiStore'
import type { ThreadSummary } from '../types/thread'
import { chatFolderThreadStart, startsInChatFolder } from './chatFolderThreadStart'
import { captureComposerAttachmentTarget } from './prepareComposerAttachments'
import { threadTitleRequest } from './threadTitleGeneration'
import { runtimeWorkspaceRootsFor } from './workspaceRuntimeRoots'

/** Starts a chat in the workspace, sends the message, and opens it. `titleText` names the chat. */
export async function startChatWithMessage(workspacePath: string, text: string, titleText: string): Promise<void> {
  const { request, remote } = captureComposerAttachmentTarget()
  const config: ThreadConfiguration = { mode: 'agent' }
  const chatFolder = startsInChatFolder(workspacePath, remote) ? await chatFolderThreadStart(titleText, config) : null
  const runtimeWorkspaceRoots = remote || chatFolder ? undefined : runtimeWorkspaceRootsFor(workspacePath)
  const title = threadTitleRequest({ bodyText: titleText }) ?? undefined
  const { thread } = await request('thread/start', {
    identity: {
      channelName: 'dotcraft-desktop',
      userId: 'local',
      channelContext: `workspace:${workspacePath}`,
      workspacePath
    },
    historyMode: 'server',
    config: chatFolder?.config ?? config,
    displayName: title?.provisionalTitle,
    cwd: chatFolder?.cwd ?? runtimeWorkspaceRoots?.[0],
    runtimeWorkspaceRoots
  }, undefined, { attachmentOwner: 'warm' }) as unknown as { thread: ThreadSummary }

  useUIStore.getState().setPendingWelcomeTurn({
    threadId: thread.id,
    text,
    inputParts: [{ type: 'text', text }],
    title
  })
  useThreadStore.getState().addThread(thread)
  useThreadStore.getState().setActiveThreadId(thread.id)
  useUIStore.getState().setActiveMainView('conversation')
}
