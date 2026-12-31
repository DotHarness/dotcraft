import type { JSX, ReactNode } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { useAutomationsStore } from '../../stores/automationsStore'
import { useLinkedChats } from '../../stores/linkedChatsStore'
import { useUIStore } from '../../stores/uiStore'
import type { LinkedChatSummary } from '../../../shared/linkedChats'
import type { ChatOrigin } from '../../utils/chatTranscript'
import { openFollowedChat, useFollowedChatDetails } from '../conductor/followedChats'
import { FollowedChatTodos, hasActiveFollowedChatTodos } from '../conductor/FollowedChatTodos'
import { openThread } from '../sidebar/projectConnectionActions'
import { SidebarEntryDetailsCard } from '../sidebar/SidebarEntryDetailsCard'
import styles from './ChatTranscript.module.css'

export function ChatOriginLine({ origin, threadId }: { origin: ChatOrigin; threadId: string | undefined }): JSX.Element {
  const t = useT()
  if (origin.kind === 'checkIn') {
    return <Hooked><span className={styles.originLabel} data-static="true"><span className={styles.originText}>{t('conductor.checkIn')}</span></span></Hooked>
  }
  if (origin.kind === 'automation') return <AutomationOrigin origin={origin} />
  return <ChatReportOrigin origin={origin} parentThreadId={threadId} />
}

export function Hooked({ children, direction = 'in' }: { children: ReactNode; direction?: 'in' | 'out' }): JSX.Element {
  return (
    <div className={styles.origin} data-direction={direction}>
      <svg className={styles.originHook} viewBox="0 0 17 12" fill="none" aria-hidden="true">
        <path d={direction === 'in' ? 'M4 11V9a8 8 0 0 1 8-8h4' : 'M4 1v2a8 8 0 0 0 8 8h4'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
      {children}
    </div>
  )
}

function AutomationOrigin({ origin }: { origin: Extract<ChatOrigin, { kind: 'automation' }> }): JSX.Element {
  const t = useT()
  const label = origin.label || t('automation.triggeredBy.badge')
  const open = (): void => {
    useUIStore.getState().setActiveMainView('automations')
    if (origin.automationId) useAutomationsStore.getState().selectAutomation(origin.automationId)
  }
  return (
    <Hooked>
      <button type="button" className={styles.originLabel} onClick={open}>
        <span className={styles.originText}>{label}</span>
      </button>
    </Hooked>
  )
}

function ChatReportOrigin({ origin, parentThreadId }: {
  origin: Extract<ChatOrigin, { kind: 'chat' }>
  parentThreadId: string | undefined
}): JSX.Element {
  const t = useT()
  const chat = useLinkedChats(parentThreadId ?? '').find((candidate) => candidate.threadId === origin.threadId)
  if (chat && parentThreadId) return <FollowedChatOrigin chat={chat} parentThreadId={parentThreadId} />
  return (
    <Hooked>
      <button type="button" className={styles.originLabel} onClick={() => void openThread(origin.threadId)}>
        <span className={styles.originText}>{origin.label || t('thread.triggeredBy.generic')}</span>
      </button>
    </Hooked>
  )
}

function FollowedChatOrigin({ chat, parentThreadId }: { chat: LinkedChatSummary; parentThreadId: string }): JSX.Element {
  return <Hooked><FollowedChatName chat={chat} parentThreadId={parentThreadId} /></Hooked>
}

export function FollowedChatName({ chat, parentThreadId, label = chat.title }: {
  chat: LinkedChatSummary
  parentThreadId: string
  label?: string
}): JSX.Element {
  const t = useT()
  const { content: detailsContent } = useFollowedChatDetails(chat)
  const content = hasActiveFollowedChatTodos(chat)
    ? <FollowedChatTodos todos={chat.todos} live={chat.status === 'running'} />
    : detailsContent
  return (
    <SidebarEntryDetailsCard label={chat.title} width={260} interactive content={content} wrapperStyle={{ display: 'flex', minWidth: 0 }}>
      <button type="button" className={styles.originLabel} onClick={() => openFollowedChat(parentThreadId, chat, t)}>
        <span className={styles.originText}>{label}</span>
      </button>
    </SidebarEntryDetailsCard>
  )
}
