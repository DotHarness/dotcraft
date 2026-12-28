import type { ThreadConfiguration } from '@dotcraft/sdk/contracts'
import { openProjectThread } from '../components/sidebar/projectConnectionActions'
import { useThreadStore } from '../stores/threadStore'
import { useUIStore } from '../stores/uiStore'
import type { WorkspaceResourceScope } from '../stores/workspaceResourceScope'
import type { WorkspaceProjectSummary } from '../../shared/workspaceProjects'
import type { ThreadSummary } from '../types/thread'
import { chatFolderThreadStart, startsInChatFolder } from './chatFolderThreadStart'
import { captureComposerAttachmentTarget, type ComposerAttachmentTarget } from './prepareComposerAttachments'
import { generateThreadTitle, threadTitleRequest, type ThreadTitleRequest } from './threadTitleGeneration'
import { runtimeWorkspaceRootsFor } from './workspaceRuntimeRoots'

async function startThread(
  { request, remote }: Pick<ComposerAttachmentTarget, 'request' | 'remote'>,
  workspacePath: string,
  titleText: string
): Promise<{ thread: ThreadSummary; title?: ThreadTitleRequest }> {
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
  return { thread, title }
}

/** Starts a chat in the workspace, sends the message, and opens it. `titleText` names the chat. */
export async function startChatWithMessage(workspacePath: string, text: string, titleText: string): Promise<void> {
  const { thread, title } = await startThread(captureComposerAttachmentTarget(), workspacePath, titleText)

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

export async function startChatInProject(
  project: WorkspaceProjectSummary,
  source: WorkspaceResourceScope,
  text: string,
  titleText: string
): Promise<void> {
  const request: ComposerAttachmentTarget['request'] = (method, params, timeoutMs, options) =>
    window.api.appServer.sendConnectionRequest(source.connectionKey, method, params, timeoutMs, {
      ...options,
      connectionId: source.connectionId
    })
  const remote = project.kind === 'remote'
  const { thread, title } = await startThread({ request, remote }, project.identityWorkspacePath || project.path, titleText)
  try {
    await request('turn/start', { threadId: thread.id, input: [{ type: 'text', text }] })
  } catch (error) {
    await request('thread/delete', { threadId: thread.id }).catch(() => undefined)
    throw error
  }
  if (title) void generateThreadTitle(thread.id, title, { request, source })
  useUIStore.getState().setActiveMainView('conversation')
  await openProjectThread(project, thread.id)
}
