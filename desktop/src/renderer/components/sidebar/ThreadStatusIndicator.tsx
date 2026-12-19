import { Pause } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { useLinkedChats } from '../../stores/linkedChatsStore'
import { useOwnedThread } from '../../stores/ownedThreadsStore'
import { useOwnedChannelUnreadCount } from '../../stores/ownedChannelStore'
import { useOwnedThreadUnreadCount, useThreadAcrossWorkspaces } from '../../stores/ownedThreadActivityStore'
import { useThreadStore } from '../../stores/threadStore'
import { isThreadUnread } from '../../utils/threadReadState'
import { isThreadRuntimeActive } from '../../utils/threadRuntime'
import { ActionTooltip } from '../ui/ActionTooltip'
import { Spinner } from '../ui/Spinner'
import { ThreadWaitingBadge } from './ThreadWaitingBadge'
import { useThreadWaitingStatus, type ThreadWaitingStatus } from './threadWaitingStatus'

export function ThreadStatusIndicator({
  threadId,
  active,
  unreadVariant = 'dot',
  includeLinkedChats = false
}: {
  threadId: string
  active: boolean
  unreadVariant?: 'dot' | 'count'
  includeLinkedChats?: boolean
}): JSX.Element | null {
  const t = useT()
  const ownedThread = useOwnedThread(threadId)
  const thread = useThreadAcrossWorkspaces(threadId)
  const turnStarted = useThreadStore((s) => s.runningTurnThreadIds.has(threadId))
  const snapshot = useThreadStore((s) => s.runtimeSnapshots.get(threadId))
  const waitingOnApproval = useThreadStore((s) => s.pendingApprovalThreadIds.has(threadId))
  const waitingOnInput = useThreadStore((s) => s.pendingUserInputThreadIds.has(threadId))
  const linkedChats = useLinkedChats(includeLinkedChats ? threadId : null)
  const channelBacked = ownedThread?.presentation === 'chat'
  const channelUnreadCount = useOwnedChannelUnreadCount(channelBacked ? threadId : null)
  const unreadCount = useOwnedThreadUnreadCount(!channelBacked && unreadVariant === 'count' ? threadId : null)

  const runtime = snapshot ?? thread?.runtime
  const ownWaiting = useThreadWaitingStatus(threadId, {
    waitingOnApproval: waitingOnApproval || runtime?.waitingOnApproval === true,
    waitingOnInput: waitingOnInput || runtime?.waitingOnInput === true
  })
  const linkedWaiting = includeLinkedChats ? resolveLinkedWaitingStatus(linkedChats) : null
  const waiting = ownWaiting ?? linkedWaiting
  const linkedFailed = includeLinkedChats && linkedChats.some((chat) => chat.status === 'failed' && chat.unread)
  const running = turnStarted || isThreadRuntimeActive(runtime)

  if (ownedThread?.paused) {
    return (
      <ActionTooltip label={t('threadEntry.paused')}>
        <span
          className="dc-status-indicator"
          role="img"
          aria-label={t('threadEntry.paused')}
          data-testid={`thread-paused-${threadId}`}
        >
          <Pause size={13} strokeWidth={2} className="dc-status-indicator__icon" aria-hidden />
        </span>
      </ActionTooltip>
    )
  }

  if (waiting) return <ThreadWaitingBadge status={waiting} />
  if (linkedFailed) {
    return (
      <span className="dc-status-indicator" role="img" aria-label={t('threadActionCard.status.failed')}>
        <span className="dc-status-indicator__dot" data-tone="error" />
      </span>
    )
  }
  if (running) {
    return (
      <span className="dc-status-indicator">
        <Spinner label={t('threadEntry.turnRunning')} />
      </span>
    )
  }
  if (active) return null
  if (channelBacked) {
    if ((thread && thread.status !== 'active') || channelUnreadCount <= 0) return null
  } else if (!thread || thread.status !== 'active' || !isThreadUnread(thread)) {
    return null
  }
  if (unreadVariant === 'count') {
    const count = channelBacked ? channelUnreadCount : Math.max(1, unreadCount)
    const display = count > 99 ? '99+' : String(count)
    return (
      <ActionTooltip label={t('threadEntry.unread')}>
        <span
          className="dc-unread-count-pill"
          role="img"
          aria-label={t('threadEntry.unread')}
          data-testid={`thread-unread-count-${threadId}`}
        >
          {display}
        </span>
      </ActionTooltip>
    )
  }
  return (
    <ActionTooltip label={t('threadEntry.unread')}>
      <span className="dc-status-indicator" role="img" aria-label={t('threadEntry.unread')}>
        <span className="dc-status-indicator__dot" data-tone="unread" />
      </span>
    </ActionTooltip>
  )
}

function resolveLinkedWaitingStatus(
  chats: readonly { status: string; waitingFor?: string }[]
): ThreadWaitingStatus {
  const waiting = chats.filter((chat) => chat.status === 'waitingForInput')
  if (waiting.some((chat) => chat.waitingFor === 'input' || chat.waitingFor === 'question')) return 'input'
  return waiting.some((chat) => chat.waitingFor === 'approval') ? 'approval' : null
}
