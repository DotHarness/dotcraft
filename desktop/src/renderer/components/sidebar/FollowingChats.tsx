import { useState, type JSX, type MouseEvent as ReactMouseEvent } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { useLinkedChatPull } from '../../stores/linkedChatPull'
import { unfollowLinkedChat, useLinkedChats } from '../../stores/linkedChatsStore'
import { useDetailPanelStore } from '../../stores/detailPanelStore'
import { canShowFollowedChat, useSideChatStore } from '../../stores/sideChatStore'
import { useThreadStore } from '../../stores/threadStore'
import { addToast } from '../../stores/toastStore'
import type { LinkedChatSummary } from '../../../shared/linkedChats'
import { openConductor } from '../conductor/conductorThread'
import { groupLinkedChats } from '../conversation/summary/linkedChatGroups'
import { ContextMenu, type ContextMenuPosition } from '../ui/ContextMenu'
import { Spinner } from '../ui/Spinner'
import { openThread } from './projectConnectionActions'
import { ThreadPullRequestGlyph } from './ThreadPullRequest'
import { ThreadWaitingBadge } from './ThreadWaitingBadge'
import styles from './FollowingChats.module.css'

const DONE_VISIBLE = 5

function useShownFollowedThreadId(parentThreadId: string): string | null {
  const tabId = useDetailPanelStore((state) => {
    const panel = state.getPanel(parentThreadId)
    return panel.detailPanelPreferredVisible && panel.activeDetailTab.kind === 'viewer' ? panel.activeDetailTab.id : null
  })
  return useSideChatStore((state) => {
    if (!tabId) return null
    for (const chat of state.chats.values()) {
      if (chat.followed && chat.tabId === tabId) return chat.threadId
    }
    return null
  })
}

export function FollowingChats({ parentThreadId, openThreadId }: {
  parentThreadId: string
  openThreadId: string | null
}): JSX.Element | null {
  const t = useT()
  const chats = useLinkedChats(parentThreadId)
  const shownThreadId = useShownFollowedThreadId(parentThreadId)
  const [doneExpanded, setDoneExpanded] = useState(false)
  const groups = groupLinkedChats(chats)
  if (groups.length === 0) return null

  return (
    <div className={styles.list} data-testid="following-chats">
      {groups.map(({ group, chats: rows }) => {
        const capped = group.key === 'chats-done' && !doneExpanded && rows.length > DONE_VISIBLE
        const visible = capped ? rows.slice(0, DONE_VISIBLE) : rows
        return (
          <section key={group.key} className={styles.group} aria-label={t(group.title)}>
            <div className={styles.heading}>{t(group.title)}</div>
            {visible.map((chat) => (
              <FollowingChatRow
                key={`${chat.projectId}:${chat.threadId}`}
                parentThreadId={parentThreadId}
                chat={chat}
                open={chat.threadId === openThreadId || (openThreadId === parentThreadId && chat.threadId === shownThreadId)}
              />
            ))}
            {capped ? (
              <button type="button" className={styles.more} onClick={() => setDoneExpanded(true)}>
                {t('threadList.showMore')}
              </button>
            ) : null}
          </section>
        )
      })}
    </div>
  )
}

function FollowingChatRow({ parentThreadId, chat, open }: {
  parentThreadId: string
  chat: LinkedChatSummary
  open: boolean
}): JSX.Element {
  const t = useT()
  const [menu, setMenu] = useState<ContextMenuPosition | null>(null)
  const openInProject = (): void => {
    void openThread(chat.threadId, chat.projectId)
  }
  const openChat = (): void => {
    if (!canShowFollowedChat(chat.projectId)) {
      openInProject()
      return
    }
    const onConductor = useThreadStore.getState().activeThreadId === parentThreadId
    void (onConductor ? Promise.resolve() : openConductor())
      .then(() => useSideChatStore.getState().showFollowed(parentThreadId, chat))
      .catch((error: unknown) => {
        addToast(t('sideChat.openFailed', { error: error instanceof Error ? error.message : String(error) }), 'error')
      })
  }
  const unfollow = (): void => {
    void unfollowLinkedChat(parentThreadId, chat).catch(() => addToast(t('summary.chats.unfollowFailed'), 'error'))
  }
  const onContextMenu = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    event.preventDefault()
    setMenu({ x: event.clientX, y: event.clientY })
  }

  return (
    <>
      <button
        type="button"
        className={styles.row}
        aria-current={open ? 'page' : undefined}
        title={`${chat.title} · ${chat.projectName}`}
        onClick={openChat}
        onContextMenu={onContextMenu}
      >
        <span className={styles.meta}>
          <span className={styles.title}>{chat.title}</span>
          <span className={styles.project}>{chat.projectName}</span>
        </span>
        <span className={styles.status}>
          <FollowingChatStatus chat={chat} open={open} />
        </span>
      </button>
      {menu ? (
        <ContextMenu
          position={menu}
          onClose={() => setMenu(null)}
          items={[
            { label: t('conductor.openInProject'), onClick: () => { setMenu(null); openInProject() } },
            { label: t('summary.chats.unfollow'), onClick: () => { setMenu(null); unfollow() } }
          ]}
        />
      ) : null}
    </>
  )
}

function FollowingChatStatus({ chat, open }: { chat: LinkedChatSummary; open: boolean }): JSX.Element | null {
  const t = useT()
  const pull = useLinkedChatPull(chat)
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
  if (!open && chat.unread && (chat.status === 'failed' || chat.status === 'completed')) {
    return (
      <span className="dc-status-indicator" role="img" aria-label={t(chat.status === 'failed' ? 'threadActionCard.status.failed' : 'threadEntry.unread')}>
        <span className="dc-status-indicator__dot" data-tone={chat.status === 'failed' ? 'error' : 'unread'} />
      </span>
    )
  }
  return pull ? <ThreadPullRequestGlyph pull={pull} /> : null
}
