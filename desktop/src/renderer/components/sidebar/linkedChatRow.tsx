import type { ReactNode } from 'react'
import { ChevronDown, ChevronRight, CornerLeftUp, MessageSquareText } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { detachLinkedChat, useLinkedChatStart } from '../../stores/linkedChatsStore'
import { addToast } from '../../stores/toastStore'
import type { ContextMenuItem } from '../ui/ContextMenu'
import { useConductorFollowItem } from '../conductor/conductorFollowItem'
import { useThreadActionTitle } from '../conversation/useThreadActionTitle'
import { useThreadStore } from '../../stores/threadStore'
import { useSidebarThreadOrderStore } from '../../stores/sidebarThreadOrderStore'
import { ActionTooltip } from '../ui/ActionTooltip'
import type { NestedFamily } from './linkedChatNesting'
import type { ThreadSummary } from '../../types/thread'
import { getSpawnedFromThreadId } from '../../utils/subAgentThreads'
import { openThread } from './projectConnectionActions'
import { SidebarEntryDetailsActionRow } from './SidebarEntryDetailsActionRow'

export function useLinkedChatRow(thread: ThreadSummary, projectKey: string): {
  menuItems: ContextMenuItem[]
  startedFrom: ReactNode
} {
  const t = useT()
  const link = useLinkedChatStart(thread.id)
  const followItem = useConductorFollowItem(thread, projectKey)
  const followItems = followItem ? [followItem] : []
  const recordedParent = getSpawnedFromThreadId(thread)
  const parent = link
    ? { threadId: link.parentThreadId, projectId: link.parentProjectId }
    : recordedParent ? { threadId: recordedParent, projectId: projectKey } : null
  const parentTitle = useThreadActionTitle(parent?.projectId ?? '', parent?.threadId ?? '', undefined)
  if (!parent) return { menuItems: followItems, startedFrom: null }

  const title = parentTitle ?? t('threadActionCard.untitled')
  const label = t('sidebar.linkedChat.startedFrom', { title })
  return {
    menuItems: link
      ? [...followItems, {
          label: t('sidebar.linkedChat.detach'),
          icon: <CornerLeftUp size={14} aria-hidden />,
          onClick: () => {
            void detachLinkedChat(link).catch(() => addToast(t('sidebar.linkedChat.detachFailed'), 'error'))
          }
        }]
      : followItems,
    startedFrom: (
      <SidebarEntryDetailsActionRow
        icon={<MessageSquareText size={14} strokeWidth={1.8} aria-hidden />}
        label={label}
        title={label}
        ariaLabel={label}
        affordance
        onClick={(event) => {
          event.stopPropagation()
          void openThread(parent.threadId, parent.projectId)
        }}
      />
    )
  }
}

export function NestedChatsToggle({
  threadId,
  family
}: {
  threadId: string
  family: NestedFamily<ThreadSummary>
}): JSX.Element {
  const t = useT()
  const pendingApproval = useThreadStore((state) => state.pendingApprovalThreadIds)
  const pendingInput = useThreadStore((state) => state.pendingUserInputThreadIds)
  const pendingPlan = useThreadStore((state) => state.pendingPlanConfirmationThreadIds)
  const running = useThreadStore((state) => state.runningTurnThreadIds)
  const waiting = family.hidden.filter(({ id, runtime }) => pendingApproval.has(id) || pendingInput.has(id) ||
    pendingPlan.has(id) || runtime?.waitingOnApproval || runtime?.waitingOnInput || runtime?.waitingOnPlanConfirmation).length
  const working = family.hidden.filter(({ id, runtime }) => running.has(id) || runtime?.running).length
  const label = family.folded
    ? [
        t('sidebar.linkedChat.showNested', { count: String(family.hidden.length) }),
        ...(waiting > 0 ? [t('sidebar.linkedChat.hiddenWaiting', { count: String(waiting) })] : []),
        ...(working > 0 ? [t('sidebar.linkedChat.hiddenWorking', { count: String(working) })] : [])
      ].join(' · ')
    : t('sidebar.linkedChat.hideNested')
  const Chevron = family.folded ? ChevronRight : ChevronDown
  return (
    <ActionTooltip label={label} placement="top">
      <button
        type="button"
        className="dc-thread-nest-toggle"
        aria-label={label}
        aria-expanded={!family.folded}
        onClick={(event) => {
          event.stopPropagation()
          useSidebarThreadOrderStore.getState().setThreadFolded(threadId, !family.folded)
        }}
      >
        <Chevron size={14} strokeWidth={2} aria-hidden />
      </button>
    </ActionTooltip>
  )
}
