import type { ReactNode } from 'react'
import { useLocale } from '../../contexts/LocaleContext'
import { translate } from '../../../shared/locales'
import { useSubAgentLookup } from '../../hooks/useSubAgentLookup'
import { canOpenBackgroundTask, openBackgroundTask } from '../../utils/backgroundTaskNavigation'
import { findSubAgentChild } from '../../utils/subAgentIdentity'
import { customBackgroundTaskKind } from '../../utils/visibleUserMessage'
import { useDesktopPluginBackgroundTaskPresenter } from '../../plugins/desktopPluginBackgroundTasks'
import { RobotAvatar } from '../agents/RobotAvatar'
import { settledSubAgentWake, taskWakeLabel } from './taskWakeDisplay'
import { TaskWakeIcon } from './TaskWakeIcon'
import type { TaskWake } from './turnActivityModel'
import { SubAgentEndingChips } from './SubAgentChips'
import type { ConversationItem } from '../../types/conversation'
import styles from './ResponseLeadingTurn.module.css'

export function ResponseLeadingTurn({ turnId, children }: { turnId: string; children: ReactNode }): JSX.Element {
  return <div className={styles.turn} data-turn-id={turnId}>{children}</div>
}

export function ResponseLeadingTurns({ children }: { children: ReactNode }): JSX.Element {
  return <div className={styles.turns}>{children}</div>
}

interface TaskWakeLineProps {
  threadId: string
  wake: TaskWake
  notice: ConversationItem
}

export function TaskWakeLine(props: TaskWakeLineProps): JSX.Element {
  return props.wake.kind === 'subagent' ? <SubAgentWakeLine {...props} /> : <WakeLine {...props} />
}

function SubAgentWakeLine({ threadId, wake, notice }: TaskWakeLineProps): JSX.Element {
  const { lookup } = useSubAgentLookup(threadId)
  const child = findSubAgentChild(lookup, null, wake.taskId, 'tree')
  const settled = settledSubAgentWake(wake, child)
  return wake.taskId && settled.status
    ? <SubAgentEndingChips items={[notice]} parentThreadId={threadId} />
    : <WakeLine threadId={threadId} wake={settled} subAgentThreadId={child?.childThreadId} />
}

function WakeLine({ threadId, wake, subAgentThreadId }: { threadId: string; wake: TaskWake; subAgentThreadId?: string }): JSX.Element {
  const locale = useLocale()
  const presenter = useDesktopPluginBackgroundTaskPresenter(customBackgroundTaskKind(wake.kind))
  const taskId = wake.taskId
  const canOpen = canOpenBackgroundTask(wake.kind, taskId, presenter)
  const content = <>
    {wake.kind === 'subagent' && wake.label
      ? <RobotAvatar name={wake.label} size={16} />
      : <TaskWakeIcon kind={wake.kind} presenter={presenter} size={16} strokeWidth={1.6} />}
    <span className={styles.label}>{taskWakeLabel(locale, wake, { threadId, presenter })}</span>
  </>
  return canOpen && taskId
    ? (
      <button
        type="button"
        className={styles.wake}
        onClick={() => openBackgroundTask(threadId, wake.kind, taskId, translate(locale, 'workflow.tab'), subAgentThreadId, { label: wake.label, status: wake.status, presenter })}
      >
        {content}
      </button>
    )
    : <div className={styles.wake}>{content}</div>
}
