import { createContext, useCallback, useContext } from 'react'
import type { FileRevealRequest } from '../../../../shared/viewer/types'
import { useConversationStore } from '../../../stores/conversationStore'
import { useDetailPanelStore } from '../../../stores/detailPanelStore'
import type { ConversationTurn } from '../../../types/conversation'

export interface ViewerChat {
  readonly threadId: string | null
  readonly workspacePath: string
  readonly turns: ConversationTurn[]
  readonly reveal: FileRevealRequest | null
  readonly onRevealed: (revision: number) => void
  readonly focusComposer: () => void
}

export const ViewerChatContext = createContext<ViewerChat | null>(null)

export function useCommentThreadId(): string | null {
  const chat = useContext(ViewerChatContext)
  const currentThreadId = useDetailPanelStore((state) => state.currentThreadId)
  return chat ? chat.threadId : currentThreadId
}

export function useCommentChat(): Pick<ViewerChat, 'threadId' | 'turns'> & { workspacePath: string | null } {
  const chat = useContext(ViewerChatContext)
  const threadId = useCommentThreadId()
  const workspacePath = useDetailPanelStore((state) => state.currentWorkspacePath)
  const turns = useConversationStore((state) => state.turns)
  return chat ?? { threadId, workspacePath, turns }
}

export function useFileReveal(tabId: string): Pick<ViewerChat, 'reveal' | 'onRevealed'> {
  const chat = useContext(ViewerChatContext)
  const threadId = useDetailPanelStore((state) => state.currentThreadId)
  const reveal = useDetailPanelStore((state) => {
    const tab = state.getThreadState(state.currentThreadId ?? '').tabs.find((entry) => entry.id === tabId)
    return tab?.kind === 'file' ? tab.pendingReveal ?? null : null
  })
  const onRevealed = useCallback((revision: number) => {
    if (threadId) useDetailPanelStore.getState().clearPendingReveal(threadId, tabId, revision)
  }, [threadId, tabId])
  return chat ?? { reveal, onRevealed }
}
