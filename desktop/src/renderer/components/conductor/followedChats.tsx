import type { JSX } from 'react'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { useDetailPanelPresentation } from '../../stores/detailPanelPresentation'
import { useUIStore } from '../../stores/uiStore'
import { useLinkedChatPulls } from '../../stores/threadPulls'
import { canShowFollowedChat, useSideChatStore } from '../../stores/sideChatStore'
import { addToast } from '../../stores/toastStore'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import type { ForgePullSummary } from '../../../shared/forgeReferences'
import type { LinkedChatSummary } from '../../../shared/linkedChats'
import { isRemoteProjectKey, sameWorkspaceProjectKey } from '../../../shared/workspaceProjectKey'
import type { ThreadSummary } from '../../types/thread'
import { getWorkspaceArchiveThreads } from '../../utils/archiveWorkspaceThread'
import { confirmThreadArchive, needsThreadTreeArchiveConfirmation } from '../../utils/confirmThreadArchive'
import { formatRelativeTime } from '../../utils/relativeTime'
import { performThreadArchive } from '../../utils/threadArchive'
import { openThread } from '../sidebar/projectConnectionActions'
import { projectIdentity } from '../sidebar/projectThreads'
import { ThreadEntryDetailsContent } from '../sidebar/ThreadEntryDetails'
import { ThreadWaitingBadge } from '../sidebar/ThreadWaitingBadge'
import { Spinner } from '../ui/Spinner'
import { isConductorThread } from './conductorThread'

type Translate = (key: string, vars?: Record<string, string | number>) => string

export function useShownFollowedThreadId(parentThreadId: string): string | null {
  const { detailPanelVisible, activeDetailTab, scope } = useDetailPanelPresentation()
  return useSideChatStore((state) => {
    if (!detailPanelVisible || scope.threadId !== parentThreadId || activeDetailTab.kind !== 'viewer') return null
    for (const chat of state.chats.values()) {
      if (chat.followed && chat.tabId === activeDetailTab.id && chat.status !== 'expired') return chat.threadId
    }
    return null
  })
}

export function openFollowedChatInProject(chat: LinkedChatSummary): void {
  void openThread(chat.threadId, chat.projectId)
}

/** Opens a followed chat in a tab of the conductor's Detail Panel, or in its project when that is not live here. */
export function openFollowedChat(parentThreadId: string, chat: LinkedChatSummary, t: Translate): void {
  if (useUIStore.getState().responsiveLayout !== 'full' || !canShowFollowedChat(chat.projectId)) {
    openFollowedChatInProject(chat)
    return
  }
  void useSideChatStore.getState().showFollowed(parentThreadId, chat)
    .catch((error: unknown) => {
      addToast(t('sideChat.openFailed', { error: error instanceof Error ? error.message : String(error) }), 'error')
    })
}

export function openLinkedChat(parentThreadId: string, chat: LinkedChatSummary, t: Translate): void {
  if (isConductorThread(parentThreadId)) openFollowedChat(parentThreadId, chat, t)
  else openFollowedChatInProject(chat)
}

export function canArchiveFollowedChat(chat: LinkedChatSummary): boolean {
  return !isRemoteProjectKey(chat.projectId) || canShowFollowedChat(chat.projectId)
}

export async function archiveFollowedChat(chat: LinkedChatSummary, t: Translate, onArchiving?: () => void): Promise<void> {
  const { projectId, threadId, workspacePath } = chat
  const threads = getWorkspaceArchiveThreads(projectId, [])
  const running = chat.status === 'running' || chat.status === 'waitingForInput' ||
    needsThreadTreeArchiveConfirmation(threadId, threads)
  const archived = await confirmThreadArchive(JSON.stringify([projectId, threadId]), running, t, () => {
    onArchiving?.()
    return performThreadArchive({
      projectKey: projectId, threadId, threads, t,
      archive: () => window.api.workspace.archiveThread(workspacePath, threadId, projectId),
      unarchive: () => window.api.appServer.sendConnectionRequest(projectId, 'thread/unarchive', { threadId })
    })
  })
  if (!archived) return
  const { chats, release } = useSideChatStore.getState()
  for (const open of chats.values()) {
    if (open.followed?.projectId === projectId && open.threadId === threadId) release(open.key)
  }
}

function useLastActiveAt(chat: LinkedChatSummary): string | undefined {
  return useWorkspaceProjectsStore(({ projects, chat: chatProject }) => {
    const project = projects.find((candidate) => sameWorkspaceProjectKey(projectIdentity(candidate), chat.projectId))
      ?? (chatProject && sameWorkspaceProjectKey(projectIdentity(chatProject), chat.projectId) ? chatProject : undefined)
    return (project?.threads as ThreadSummary[] | undefined)
      ?.find((thread) => thread.id === chat.threadId)?.lastActiveAt
  })
}

export function useFollowedChatDetails(chat: LinkedChatSummary): {
  content: JSX.Element
  pull: ForgePullSummary | null
  relativeTime: string | undefined
} {
  const locale = useLocale()
  const associated = useLinkedChatPulls(chat)
  const pull = associated[0] ?? null
  const lastActiveAt = useLastActiveAt(chat)
  const relativeTime = lastActiveAt ? formatRelativeTime(lastActiveAt, new Date(), locale) : undefined
  return {
    pull,
    relativeTime,
    content: (
      <ThreadEntryDetailsContent
        title={chat.title}
        projectName={chat.projectName}
        origin={<FollowedChatMark chat={chat} />}
        relativeTime={relativeTime}
        branchLabel={chat.git?.branch || chat.git?.worktreeBranch || null}
        pull={pull}
        associated={associated}
      />
    )
  }
}

/** A chat that ended normally carries no mark. */
export function FollowedChatMark({ chat }: { chat: LinkedChatSummary }): JSX.Element | null {
  const t = useT()
  if (chat.status === 'waitingForInput') {
    return <ThreadWaitingBadge status={chat.waitingFor === 'approval' ? 'approval' : 'input'} />
  }
  if (chat.status === 'running') {
    return (
      <span className="dc-status-indicator">
        <Spinner label={t('threadEntry.turnRunning')} />
      </span>
    )
  }
  if (chat.status === 'failed') {
    return (
      <span className="dc-status-indicator" role="img" aria-label={t('threadActionCard.status.failed')}>
        <span className="dc-status-indicator__dot" data-tone="error" />
      </span>
    )
  }
  return null
}
