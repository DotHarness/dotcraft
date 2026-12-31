import { useRef, useState, type JSX, type MouseEvent as ReactMouseEvent } from 'react'
import { Archive, FolderOpen, MessageSquare, MoreHorizontal, Unlink } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { unfollowLinkedChat, useLinkedChats } from '../../stores/linkedChatsStore'
import { addToast } from '../../stores/toastStore'
import type { LinkedChatSummary } from '../../../shared/linkedChats'
import { groupLinkedChats } from '../conversation/summary/linkedChatGroups'
import { PanelEmpty } from '../detail/PanelEmpty'
import { ConductorIcon } from './ConductorIcon'
import { useConductorByThread } from './conductorThread'
import { ConductorPullsSection } from './ConductorPullsSection'
import { ConductorPreviewsSection } from './ConductorPreviewsSection'
import { GLYPH, Section } from '../conversation/summary/SummaryRows'
import { SidebarEntryDetailsCard } from '../sidebar/SidebarEntryDetailsCard'
import { ThreadPullRequestGlyph } from '../sidebar/ThreadPullRequest'
import { ThreadRowTitle } from '../sidebar/ThreadRowTitle'
import { ContextMenu, type ContextMenuPosition } from '../ui/ContextMenu'
import { IconButton } from '../ui/IconButton'
import { archiveFollowedChat, canArchiveFollowedChat, FollowedChatMark, openFollowedChat, openFollowedChatInProject, useFollowedChatDetails, useShownFollowedThreadId } from './followedChats'
import styles from './ConductorTab.module.css'

const DONE_VISIBLE = 5

export function ConductorTab({ parentThreadId }: { parentThreadId: string }): JSX.Element {
  const t = useT()
  const chats = useLinkedChats(parentThreadId)
  const shownThreadId = useShownFollowedThreadId(parentThreadId)
  const [doneExpanded, setDoneExpanded] = useState(false)
  const paused = useConductorByThread(parentThreadId)?.paused === true
  const groups = groupLinkedChats(chats)

  if (groups.length === 0) {
    return (
      <div className={`conversation-summary ${styles.panel} ${styles.panelEmpty}`} data-variant="panel" role="tabpanel" aria-label={t('conductor.name')}>
        <PanelEmpty
          icon={<ConductorIcon size={20} strokeWidth={1.6} aria-hidden />}
          title={t('conductor.tabEmpty')}
          hint={paused ? undefined : t('conductor.tabEmptyHint', { action: t('conductor.follow') })}
        />
      </div>
    )
  }

  return (
    <div className={`conversation-summary ${styles.panel}`} data-variant="panel" role="tabpanel" aria-label={t('conductor.name')}>
      {groups.map(({ group, chats: rows }) => {
        const capped = group.key === 'chats-done' && !doneExpanded && rows.length > DONE_VISIBLE
        const visible = capped ? rows.slice(0, DONE_VISIBLE) : rows
        return (
          <Section
            key={group.key}
            sectionKey={`conductor-${group.key}`}
            title={t(group.title)}
            count={rows.length}
            footer={capped ? (
              <button type="button" className={styles.more} onClick={() => setDoneExpanded(true)}>
                {t('threadList.showMore')}
              </button>
            ) : undefined}
          >
            {visible.map((chat) => (
              <ChatRow
                key={`${chat.projectId}:${chat.threadId}`}
                parentThreadId={parentThreadId}
                chat={chat}
                shown={chat.threadId === shownThreadId}
              />
            ))}
          </Section>
        )
      })}
      <ConductorPullsSection threadId={parentThreadId} />
      <ConductorPreviewsSection parentThreadId={parentThreadId} />
    </div>
  )
}

function ChatRow({ parentThreadId, chat, shown }: {
  parentThreadId: string
  chat: LinkedChatSummary
  shown: boolean
}): JSX.Element {
  const t = useT()
  const { content, pull, relativeTime } = useFollowedChatDetails(chat)
  const [menu, setMenu] = useState<ContextMenuPosition | null>(null)
  const rowRef = useRef<HTMLLIElement>(null)
  const moreLabel = t('conductor.chatActions')
  const openMenu = (event: ReactMouseEvent<HTMLElement>): void => {
    event.preventDefault()
    setMenu({ x: event.clientX, y: event.clientY })
  }

  return (
    <li ref={rowRef} className="conversation-summary-row-item">
      <SidebarEntryDetailsCard label={chat.title} width={260} interactive content={content}>
        <button
          type="button"
          className="conversation-summary-row conversation-summary-row--action"
          data-title-marquee="true"
          aria-current={shown ? 'page' : undefined}
          onClick={() => openFollowedChat(parentThreadId, chat, t)}
          onContextMenu={openMenu}
        >
          <span className="conversation-summary-row__leading" aria-hidden="true"><MessageSquare {...GLYPH} /></span>
          <span className={styles.text}>
            <span className={styles.title}><ThreadRowTitle title={chat.title} /></span>
            {/* Separates the parts of the accessible name. */}
            {' '}
            {chat.detail ? <span className={styles.detail}>{chat.detail}</span> : null}
          </span>
          {' '}
          <span className="conversation-summary-row__meta">
            <ChatRowStatus chat={chat} shown={shown} pull={pull} relativeTime={relativeTime} />
          </span>
        </button>
      </SidebarEntryDetailsCard>
      <span className="conversation-summary-row__trailing">
        <IconButton
          size={24}
          icon={<MoreHorizontal size={14} strokeWidth={1.75} aria-hidden />}
          label={moreLabel}
          tooltipLabel={moreLabel}
          aria-expanded={menu !== null}
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect()
            setMenu({ x: rect.left, y: rect.bottom + 4 })
          }}
        />
      </span>
      {menu ? (
        <ContextMenu
          position={menu}
          onClose={() => setMenu(null)}
          items={[
            {
              label: t('conductor.openInProject'),
              icon: <FolderOpen size={14} aria-hidden />,
              onClick: () => openFollowedChatInProject(chat)
            },
            {
              label: t('summary.chats.unfollow'),
              icon: <Unlink size={14} aria-hidden />,
              onClick: () => {
                void unfollowLinkedChat(parentThreadId, chat).catch(() => addToast(t('summary.chats.unfollowFailed'), 'error'))
              }
            },
            {
              label: t('threadEntry.archive'),
              icon: <Archive size={14} aria-hidden />,
              disabled: !canArchiveFollowedChat(chat),
              title: canArchiveFollowedChat(chat) ? undefined : t('conductor.archiveConnectFirst'),
              onClick: () => {
                const byKeyboard = document.activeElement?.matches(':focus-visible') === true
                void archiveFollowedChat(chat, t, () => { if (byKeyboard) focusNeighbor(rowRef.current) })
              }
            }
          ]}
        />
      ) : null}
    </li>
  )
}

function focusNeighbor(row: HTMLElement | null): void {
  const neighbor = row?.nextElementSibling ?? row?.previousElementSibling
  neighbor?.querySelector<HTMLElement>('.conversation-summary-row--action')?.focus()
}

function ChatRowStatus({ chat, shown, pull, relativeTime }: {
  chat: LinkedChatSummary
  shown: boolean
  pull: ReturnType<typeof useFollowedChatDetails>['pull']
  relativeTime: string | undefined
}): JSX.Element | null {
  const t = useT()
  if (chat.status === 'running') {
    const progress = chat.progress && chat.progress.done < chat.progress.total ? chat.progress : null
    return (
      <span className={styles.runningMeta}>
        {progress ? (
          <span
            className={styles.progress}
            aria-label={t('conversation.todo.progress', { done: progress.done, total: progress.total })}
          >
            {progress.done}/{progress.total}
          </span>
        ) : null}
        <FollowedChatMark chat={chat} />
      </span>
    )
  }
  if (chat.status === 'waitingForInput') return <FollowedChatMark chat={chat} />
  if (!shown && chat.unread && (chat.status === 'failed' || chat.status === 'completed')) {
    return (
      <span className="dc-status-indicator" role="img" aria-label={t(chat.status === 'failed' ? 'threadActionCard.status.failed' : 'threadEntry.unread')}>
        <span className="dc-status-indicator__dot" data-tone={chat.status === 'failed' ? 'error' : 'unread'} />
      </span>
    )
  }
  if (pull) return <ThreadPullRequestGlyph pull={pull} />
  if (chat.status === 'failed' || chat.status === 'stopped') {
    return <>{t(chat.status === 'failed' ? 'threadActionCard.status.failed' : 'threadActionCard.status.stopped')}</>
  }
  return relativeTime ? <>{relativeTime}</> : null
}
