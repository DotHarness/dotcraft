import { useCallback, useEffect, useState, type JSX } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { forgeRefNumberLabel, forgeRefUrl, truncateForgeRefTitle, type ForgePullSummary } from '../../../../shared/forgeReferences'
import type { LinkedChatSummary } from '../../../../shared/linkedChats'
import { useLinkedChatPull } from '../../../stores/linkedChatPull'
import { useLinkedChats } from '../../../stores/linkedChatsStore'
import { ForgeRefGlyph } from '../forgeReferences/forgeRefState'
import { openForgeLink } from '../forgeReferences/openForgeLink'
import { Row, Section } from './SummaryRows'

const PLAIN_CLICK = { ctrlKey: false, metaKey: false, shiftKey: false, button: 0 } as const

interface ChatPull {
  readonly chat: LinkedChatSummary
  readonly pull: ForgePullSummary
}

export function LinkedChatPullsSection({ threadId }: { threadId: string }): JSX.Element {
  const t = useT()
  const chats = useLinkedChats(threadId)
  const [pulls, setPulls] = useState<ReadonlyMap<string, ChatPull>>(new Map())
  const report = useCallback((key: string, value: ChatPull | null) => {
    setPulls((current) => {
      const existing = current.get(key)
      if (value ? existing?.pull === value.pull && existing.chat === value.chat : !existing) return current
      const next = new Map(current)
      if (value) next.set(key, value)
      else next.delete(key)
      return next
    })
  }, [])
  const keys = new Set(chats.map(chatKey))
  const rows = [...pulls.entries()]
    .filter(([key]) => keys.has(key))
    .map(([, value]) => value)
    .sort((a, b) => b.chat.createdAt.localeCompare(a.chat.createdAt))

  return (
    <>
      {chats.map((chat) => <PullProbe key={chatKey(chat)} chat={chat} onPull={report} />)}
      {rows.length > 0 ? (
        <Section sectionKey="pull-requests" title={t('summary.pullRequests')} count={rows.length}>
          {rows.map(({ chat, pull }) => {
            const label = `${forgeRefNumberLabel(pull)} · ${truncateForgeRefTitle(pull.title)}`
            return (
              <Row
                key={chatKey(chat)}
                leading={<ForgeRefGlyph refData={pull} size={14} />}
                label={label}
                inline={chat.projectName}
                title={`${pull.title} · ${chat.projectName}`}
                onClick={() => void openForgeLink(forgeRefUrl(pull), PLAIN_CLICK, t)}
              />
            )
          })}
        </Section>
      ) : null}
    </>
  )
}

function PullProbe({ chat, onPull }: {
  chat: LinkedChatSummary
  onPull: (key: string, value: ChatPull | null) => void
}): null {
  const pull = useLinkedChatPull(chat)
  const key = chatKey(chat)
  useEffect(() => {
    onPull(key, pull ? { chat, pull } : null)
  }, [chat, key, onPull, pull])
  useEffect(() => () => onPull(key, null), [key, onPull])
  return null
}

function chatKey(chat: Pick<LinkedChatSummary, 'projectId' | 'threadId'>): string {
  return `${chat.projectId}:${chat.threadId}`
}
