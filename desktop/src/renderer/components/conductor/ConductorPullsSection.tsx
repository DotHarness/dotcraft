import type { JSX } from 'react'
import { forgePullKey } from '../../../shared/forgeReferences'
import { useLinkedChats } from '../../stores/linkedChatsStore'
import { useAutoFixStore } from '../../stores/pullRequestAutoFixStore'
import type { ChatPull } from '../conversation/forgeReferences/PullRequestLink'
import { PullRequestsSection } from '../conversation/summary/PullRequestsSection'
import { linkedChatKey, usePullsByChat } from './linkedChatPulls'

export function ConductorPullsSection({ threadId }: { threadId: string }): JSX.Element {
  const chats = useLinkedChats(threadId)
  const watched = useAutoFixStore((s) => s.watchedViews)
  const { pullsByChat, probes } = usePullsByChat(chats)

  const rows = new Map<string, ChatPull>()
  for (const chat of [...chats].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    for (const pull of pullsByChat.get(linkedChatKey(chat)) ?? []) {
      const key = forgePullKey(pull)
      if (!rows.has(key) || watched[chat.threadId]?.some((watch) => forgePullKey(watch.pull) === key)) {
        rows.set(key, { threadId: chat.threadId, workspacePath: chat.workspacePath, pull })
      }
    }
  }

  return (
    <>
      {probes}
      <PullRequestsSection sectionKey="conductor-pull-requests" rows={[...rows.values()]} />
    </>
  )
}
