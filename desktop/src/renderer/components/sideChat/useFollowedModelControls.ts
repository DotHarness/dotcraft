import { useEffect, useMemo, useState } from 'react'
import { requestSideChat, type SideChat } from '../../stores/sideChatStore'
import type { Thread } from '../../types/thread'
import { useComposerModelControls, type ModelControlsTarget } from '../conversation/useComposerModelControls'

export function useFollowedModelControls(chat: SideChat) {
  const threadId = chat.followed ? chat.threadId ?? null : null
  const [thread, setThread] = useState<Thread | null>(null)

  useEffect(() => {
    setThread(null)
    if (!threadId) return
    let live = true
    void requestSideChat(chat.key, 'thread/read', { threadId })
      .then((result) => { if (live) setThread((result as { thread?: Thread }).thread ?? null) })
      .catch(() => {})
    return () => { live = false }
  }, [chat.key, threadId])

  const target = useMemo<ModelControlsTarget>(() => ({
    request: (method, params) => requestSideChat(chat.key, method, params),
    configured: (id, configuration) => setThread((current) => current?.id === id
      ? { ...current, configuration: configuration as Thread['configuration'] }
      : current),
    isCurrent: () => true
  }), [chat.key])

  return useComposerModelControls({ activeThread: thread, activeThreadId: threadId, target })
}
