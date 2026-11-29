import { memo, type CSSProperties } from 'react'
import { MessageSquareText } from 'lucide-react'
import { sameWorkspaceProjectKey } from '../../../shared/workspaceProjectKey'
import { useT } from '../../contexts/LocaleContext'
import { useLinkedChats } from '../../stores/linkedChatsStore'
import { useThreadStore } from '../../stores/threadStore'
import { threadActionProjectKey, type ThreadToolAction } from '../../utils/threadToolDisplay'
import { RunningShimmer } from '../ui/RunningShimmer'
import { openThread } from '../sidebar/projectConnectionActions'
import { useThreadActionTitle } from './useThreadActionTitle'

interface ThreadActionCardProps {
  action: ThreadToolAction
}

export const ThreadActionCard = memo(function ThreadActionCard({ action }: ThreadActionCardProps): JSX.Element {
  const t = useT()
  const projectKey = threadActionProjectKey(action)
  const parentThreadId = useThreadStore((s) => s.activeThreadId)
  const linked = useLinkedChats(parentThreadId).find((chat) =>
    chat.threadId === action.threadId && sameWorkspaceProjectKey(chat.projectId, projectKey)
  )
  const runningHere = useThreadStore((s) =>
    sameWorkspaceProjectKey(s.threadListProjectKey, projectKey) && s.runningTurnThreadIds.has(action.threadId)
  )
  const title = useThreadActionTitle(projectKey, action.threadId, linked?.title.trim() || action.displayName?.trim())

  const isCreated = action.kind === 'created'
  const status = linked?.status ?? (runningHere ? 'running' : undefined)
  const working = !action.queued && (status === 'running' || status === 'waitingForInput')
  const outcome = t(action.queued ? 'threadActionCard.queuedSubtitle'
    : isCreated ? 'threadActionCard.createdTitle' : 'threadActionCard.messagedTitle')
  const name = title ?? (isCreated ? t('threadActionCard.untitled') : undefined)
  const subtitle = working ? t('threadActionCard.working')
    : action.queued ? outcome : linked?.projectName ?? outcome

  return (
    <button
      type="button"
      className="dc-thread-action-card"
      aria-label={name ? t('threadActionCard.openChatAria', { name }) : t('threadActionCard.openChat')}
      onClick={() => void openThread(action.threadId, action.projectId ?? action.workspacePath)}
      style={cardStyle}
    >
      <MessageSquareText size={16} strokeWidth={1.8} aria-hidden style={iconStyle} />
      <span style={textWrapStyle}>
        {name || subtitle !== outcome ? (
          <>
            <span style={titleStyle}>{name ?? outcome}</span>
            <RunningShimmer active={working} style={subtitleStyle}>{subtitle}</RunningShimmer>
          </>
        ) : (
          <RunningShimmer active={working} style={titleStyle}>{outcome}</RunningShimmer>
        )}
      </span>
    </button>
  )
})

const cardStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '12px',
  width: '100%',
  minHeight: '56px',
  padding: '10px 14px',
  border: '1px solid var(--border-default)',
  borderRadius: '8px',
  color: 'inherit',
  cursor: 'pointer',
  textAlign: 'left',
  font: 'inherit'
}

const iconStyle: CSSProperties = {
  flexShrink: 0,
  color: 'var(--text-secondary)'
}

const textWrapStyle: CSSProperties = {
  minWidth: 0,
  flex: 1,
  display: 'block'
}

const titleStyle: CSSProperties = {
  display: 'block',
  fontSize: 'var(--conversation-font-size)',
  lineHeight: 'var(--conversation-line-height)',
  fontWeight: 600,
  color: 'var(--text-primary)',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap'
}

const subtitleStyle: CSSProperties = {
  display: 'block',
  marginTop: '2px',
  fontSize: 'var(--conversation-secondary-size)',
  lineHeight: 'var(--conversation-line-height)',
  color: 'var(--text-secondary)',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap'
}
