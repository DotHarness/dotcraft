import { memo, useMemo } from 'react'
import { sameWorkspaceProjectKey } from '../../../shared/workspaceProjectKey'
import { useT } from '../../contexts/LocaleContext'
import { useConversationStore } from '../../stores/conversationStore'
import { useLinkedChats } from '../../stores/linkedChatsStore'
import { useThreadStore } from '../../stores/threadStore'
import { threadActionProjectKey, turnThreadActions, type ThreadToolAction } from '../../utils/threadToolDisplay'
import { openThread } from '../sidebar/projectConnectionActions'
import { ChatLineMark, type StepDotsState } from './ChatLineMark'
import { FollowedChatName, Hooked } from './ChatOriginLine'
import { useThreadActionTitle } from './useThreadActionTitle'
import styles from './ChatTranscript.module.css'

export const ChatHandoffLines = memo(function ChatHandoffLines({ turnId, parentThreadId }: {
  turnId: string
  parentThreadId: string | undefined
}): JSX.Element | null {
  const items = useConversationStore((s) => s.turns.find((turn) => turn.id === turnId)?.items)
  const actions = useMemo(() => items ? turnThreadActions(items) : [], [items])
  if (actions.length === 0) return null
  return (
    <div className={styles.handoffs}>
      {actions.map((action) => (
        <ChatHandoffLine
          key={JSON.stringify([action.kind, threadActionProjectKey(action), action.threadId])}
          action={action}
          parentThreadId={parentThreadId}
        />
      ))}
    </div>
  )
})

function ChatHandoffLine({ action, parentThreadId }: { action: ThreadToolAction; parentThreadId: string | undefined }): JSX.Element {
  const t = useT()
  const projectKey = threadActionProjectKey(action)
  const linked = useLinkedChats(parentThreadId ?? '').find((chat) =>
    chat.threadId === action.threadId && sameWorkspaceProjectKey(chat.projectId, projectKey)
  )
  const runningHere = useThreadStore((s) =>
    sameWorkspaceProjectKey(s.threadListProjectKey, projectKey) && s.runningTurnThreadIds.has(action.threadId)
  )
  const title = useThreadActionTitle(projectKey, action.threadId, linked?.title.trim() || action.displayName?.trim())
    ?? t('threadActionCard.untitled')
  const status = linked?.status ?? (runningHere ? 'running' : undefined)
  const parked = status === 'waitingForInput'
  const resolved = status === 'completed'
  const progress = linked?.progress
  const dots: StepDotsState | undefined = progress && (status === 'running' || parked)
    ? { ...progress, running: status === 'running' }
    : undefined
  const said = parked ? t('summary.chats.needsYou') : resolved ? t('summary.chats.done')
    : status === 'running' ? t('summary.chats.inProgress') : null

  return (
    <Hooked direction="out">
      {linked && parentThreadId ? (
        <FollowedChatName chat={linked} parentThreadId={parentThreadId} label={title} />
      ) : (
        <button
          type="button"
          className={styles.originLabel}
          aria-label={t('threadActionCard.openChatAria', { name: title })}
          onClick={() => void openThread(action.threadId, action.projectId ?? action.workspacePath)}
        >
          <span className={styles.originText}>{title}</span>
        </button>
      )}
      <ChatLineMark
        resolved={resolved}
        dots={dots}
        waiting={status === 'running' && dots === undefined}
        parked={parked}
        parkedTone={linked?.waitingFor === 'approval' ? 'approval' : 'input'}
      />
      {said ? <span className={styles.srOnly}>{said}</span> : null}
    </Hooked>
  )
}
