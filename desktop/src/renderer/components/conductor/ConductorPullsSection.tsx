import { useCallback, useEffect, useState, type JSX } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { forgeRefNumberLabel, forgeRefUrl, type ForgePullSummary } from '../../../shared/forgeReferences'
import type { LinkedChatSummary } from '../../../shared/linkedChats'
import { useLinkedChatPull } from '../../stores/linkedChatPull'
import { useLinkedChats } from '../../stores/linkedChatsStore'
import { ForgeRefGlyph } from '../conversation/forgeReferences/forgeRefState'
import { openForgeLink } from '../conversation/forgeReferences/openForgeLink'
import { Section } from '../conversation/summary/SummaryRows'
import { ThreadRowTitle } from '../sidebar/ThreadRowTitle'
import styles from './ConductorTab.module.css'

const PLAIN_CLICK = { ctrlKey: false, metaKey: false, shiftKey: false, button: 0 } as const

interface ChatPull {
  readonly chat: LinkedChatSummary
  readonly pull: ForgePullSummary
}

export function ConductorPullsSection({ threadId }: { threadId: string }): JSX.Element {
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
          {rows.map(({ chat, pull }) => (
            <li key={chatKey(chat)}>
              <button
                type="button"
                className="conversation-summary-row conversation-summary-row--action"
                data-title-marquee="true"
                onClick={() => void openForgeLink(forgeRefUrl(pull), PLAIN_CLICK, t)}
              >
                <span className="conversation-summary-row__leading" aria-hidden="true"><ForgeRefGlyph refData={pull} size={14} /></span>
                <span className={styles.title}><ThreadRowTitle title={pull.title} /></span>
                {' '}
                <span className="conversation-summary-row__meta">{forgeRefNumberLabel(pull)}</span>
              </button>
            </li>
          ))}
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
