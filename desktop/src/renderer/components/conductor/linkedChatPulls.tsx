import { memo, useCallback, useEffect, useState, type JSX } from 'react'
import type { ForgePullSummary } from '../../../shared/forgeReferences'
import type { LinkedChatSummary } from '../../../shared/linkedChats'
import { useLinkedChatPulls } from '../../stores/threadPulls'

export type PullsByChat = ReadonlyMap<string, readonly ForgePullSummary[]>

/** Collects the pull requests of several chats. `probes` must be rendered for the map to fill. */
export function usePullsByChat(chats: readonly LinkedChatSummary[]): { pullsByChat: PullsByChat; probes: JSX.Element[] } {
  const [pullsByChat, setPullsByChat] = useState<PullsByChat>(new Map())
  const report = useCallback((key: string, pulls: readonly ForgePullSummary[]) => {
    setPullsByChat((current) => {
      const existing = current.get(key)
      if (pulls.length ? existing === pulls : !existing) return current
      const next = new Map(current)
      if (pulls.length) next.set(key, pulls)
      else next.delete(key)
      return next
    })
  }, [])
  return {
    pullsByChat,
    probes: chats.map((chat) => <PullProbe key={linkedChatKey(chat)} chat={chat} onPulls={report} />)
  }
}

const PullProbe = memo(function PullProbe({ chat, onPulls }: {
  chat: LinkedChatSummary
  onPulls: (key: string, pulls: readonly ForgePullSummary[]) => void
}): null {
  const pulls = useLinkedChatPulls(chat)
  const key = linkedChatKey(chat)
  useEffect(() => { onPulls(key, pulls) }, [key, onPulls, pulls])
  useEffect(() => () => onPulls(key, []), [key, onPulls])
  return null
})

export function linkedChatKey(chat: Pick<LinkedChatSummary, 'projectId' | 'threadId'>): string {
  return `${chat.projectId}:${chat.threadId}`
}
