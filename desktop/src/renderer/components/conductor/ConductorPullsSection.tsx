import { memo, useCallback, useEffect, useState, type JSX } from 'react'
import { forgePullKey, type ForgePullSummary } from '../../../shared/forgeReferences'
import type { LinkedChatSummary } from '../../../shared/linkedChats'
import { useLinkedChats } from '../../stores/linkedChatsStore'
import { useAutoFixStore } from '../../stores/pullRequestAutoFixStore'
import { useLinkedChatPulls } from '../../stores/threadPulls'
import type { ChatPull } from '../conversation/forgeReferences/PullRequestLink'
import { PullRequestsSection } from '../conversation/summary/PullRequestsSection'

export function ConductorPullsSection({ threadId }: { threadId: string }): JSX.Element {
  const chats = useLinkedChats(threadId)
  const watched = useAutoFixStore((s) => s.watchedViews)
  const [byChat, setByChat] = useState<ReadonlyMap<string, readonly ForgePullSummary[]>>(new Map())
  const report = useCallback((key: string, pulls: readonly ForgePullSummary[]) => {
    setByChat((current) => {
      const existing = current.get(key)
      if (pulls.length ? existing === pulls : !existing) return current
      const next = new Map(current)
      if (pulls.length) next.set(key, pulls)
      else next.delete(key)
      return next
    })
  }, [])

  const rows = new Map<string, ChatPull>()
  for (const chat of [...chats].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    for (const pull of byChat.get(chatKey(chat)) ?? []) {
      const key = forgePullKey(pull)
      if (!rows.has(key) || watched[chat.threadId]?.some((watch) => forgePullKey(watch.pull) === key)) {
        rows.set(key, { threadId: chat.threadId, workspacePath: chat.workspacePath, pull })
      }
    }
  }

  return (
    <>
      {chats.map((chat) => <PullProbe key={chatKey(chat)} chat={chat} onPulls={report} />)}
      <PullRequestsSection sectionKey="conductor-pull-requests" rows={[...rows.values()]} />
    </>
  )
}

const PullProbe = memo(function PullProbe({ chat, onPulls }: {
  chat: LinkedChatSummary
  onPulls: (key: string, pulls: readonly ForgePullSummary[]) => void
}): null {
  const pulls = useLinkedChatPulls(chat)
  const key = chatKey(chat)
  useEffect(() => { onPulls(key, pulls) }, [key, onPulls, pulls])
  useEffect(() => () => onPulls(key, []), [key, onPulls])
  return null
})

function chatKey(chat: LinkedChatSummary): string {
  return `${chat.projectId}:${chat.threadId}`
}
