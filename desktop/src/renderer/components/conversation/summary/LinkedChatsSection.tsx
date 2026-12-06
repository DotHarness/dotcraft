import { useState, type JSX } from 'react'
import { MessageSquare, Unlink } from 'lucide-react'
import { useT } from '../../../contexts/LocaleContext'
import { unfollowLinkedChat, useLinkedChats } from '../../../stores/linkedChatsStore'
import type { LinkedChatSummary } from '../../../../shared/linkedChats'
import { groupLinkedChats } from './linkedChatGroups'
import { openThread } from '../../sidebar/projectConnectionActions'
import { IconButton } from '../../ui/IconButton'
import { Spinner } from '../../ui/Spinner'
import type { SummaryServices } from './summaryServices'
import { GLYPH, Row, Section } from './SummaryRows'

const OUTCOME = {
  failed: 'threadActionCard.status.failed',
  stopped: 'threadActionCard.status.stopped'
} as const

const ACTION_GLYPH = { size: 14, strokeWidth: 1.75 } as const

export function LinkedChatsSection({ services, threadId }: { services: SummaryServices; threadId: string }): JSX.Element {
  const t = useT()
  const chats = useLinkedChats(threadId)
  const [unfollowing, setUnfollowing] = useState<string | null>(null)
  const unfollow = async (chat: LinkedChatSummary): Promise<void> => {
    if (unfollowing) return
    setUnfollowing(chat.threadId)
    try {
      await unfollowLinkedChat(threadId, chat)
    } catch {
      services.ui.showError(t('summary.chats.unfollowFailed'))
    } finally {
      setUnfollowing(null)
    }
  }
  return (
    <>
      {groupLinkedChats(chats).map(({ group, chats: rows }) => (
        <Section key={group.key} sectionKey={group.key} title={t(group.title)} count={rows.length}>
          {rows.map((chat) => (
            <ChatRow
              key={`${chat.projectId}:${chat.threadId}`}
              chat={chat}
              busy={unfollowing === chat.threadId}
              disabled={unfollowing !== null}
              onUnfollow={() => void unfollow(chat)}
            />
          ))}
        </Section>
      ))}
    </>
  )
}

function ChatRow({ chat, busy, disabled, onUnfollow }: {
  chat: LinkedChatSummary
  busy: boolean
  disabled: boolean
  onUnfollow: () => void
}): JSX.Element {
  const t = useT()
  const outcome = chat.status === 'failed' || chat.status === 'stopped' ? t(OUTCOME[chat.status]) : undefined
  const label = t('summary.chats.unfollow')
  return (
    <Row
      leading={<MessageSquare {...GLYPH} />}
      label={chat.title}
      inline={chat.projectName}
      meta={outcome}
      title={`${chat.title} · ${chat.projectName}`}
      onClick={() => void openThread(chat.threadId, chat.projectId)}
      trailing={
        <IconButton
          size={24}
          icon={busy ? <Spinner size={14} /> : <Unlink {...ACTION_GLYPH} />}
          label={label}
          tooltipLabel={label}
          disabled={disabled}
          aria-busy={busy || undefined}
          onClick={onUnfollow}
        />
      }
    />
  )
}
