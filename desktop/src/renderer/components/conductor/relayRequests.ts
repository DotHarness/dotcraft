import { useMemo } from 'react'
import { create } from 'zustand'
import { useLinkedChats } from '../../stores/linkedChatsStore'
import { useSideChatStore, type SideChat } from '../../stores/sideChatStore'
import type { LinkedChatSummary } from '../../../shared/linkedChats'
import { useShownFollowedThreadId } from './followedChats'

export type RelayRequest = PendingRelay | { kind: 'nextStep'; chat: LinkedChatSummary }

export interface PendingRelay {
  kind: 'approval' | 'question'
  chat: LinkedChatSummary
  side: SideChat
}

export interface RelayReceipt {
  id: string
  conductorThreadId: string
  chat: LinkedChatSummary
  /** Each question with the chosen row: its number, label, and description. */
  answers: Array<{ question: string; number: number; answer: string; description?: string }>
  at: number
  /** The transcript entry the question card followed when it was answered, so the receipt keeps its place. */
  afterKey: string | null
}

interface ConductorRelayState {
  receipts: RelayReceipt[]
  addReceipt(receipt: RelayReceipt): void
  reset(): void
}

/** Answered question receipts for this app session only: the conductor's own thread does not record them. */
export const useConductorRelayStore = create<ConductorRelayState>((set) => ({
  receipts: [],
  addReceipt: (receipt) => set((state) => ({ receipts: [...state.receipts, receipt] })),
  reset: () => set({ receipts: [] })
}))

export function useRelayRequests(threadId: string): {
  waiting: LinkedChatSummary[]
  relayed: RelayRequest[]
} {
  const linked = useLinkedChats(threadId)
  const sideChats = useSideChatStore((state) => state.chats)
  const shown = useShownFollowedThreadId(threadId)
  return useMemo(() => {
    const waiting: LinkedChatSummary[] = []
    const relayed: RelayRequest[] = []
    for (const chat of linked) {
      if (chat.status !== 'waitingForInput') continue
      if (chat.waitingFor === 'question') {
        relayed.push({ kind: 'nextStep', chat })
        continue
      }
      waiting.push(chat)
      const side = [...sideChats.values()].find((candidate) => candidate.threadId === chat.threadId)
      if (!side) continue
      if (side.pendingApprovals.length > 0) {
        if (chat.threadId !== shown) relayed.push({ kind: 'approval', chat, side })
      } else if (side.pendingUserInput && side.pendingUserInput.questions.length > 0
        && side.pendingUserInput.questions.every((question) => question.isSecret !== true)) relayed.push({ kind: 'question', chat, side })
    }
    return { waiting, relayed }
  }, [linked, sideChats, shown])
}
