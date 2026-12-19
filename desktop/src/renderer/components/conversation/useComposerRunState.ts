import { useMemo } from 'react'
import { useComposerPreferencesStore } from '../../stores/composerPreferencesStore'
import type { ContextUsage } from '../../stores/contextUsage'
import { getThreadConversation, useConversationStore } from '../../stores/conversationStore'
import { captureThreadConnection } from '../../stores/threadConnectionStore'
import type { TypedAppServerRequestApi } from '../../../shared/appServerBoundary'
import type { ConversationTurn, QueuedTurnInput } from '../../types/conversation'
import { isVisibleQueuedInput } from '../../utils/visibleUserMessage'

export interface ComposerQueue {
  threadId: string
  activeTurnId: string | null
  compacting: boolean
  paused?: boolean
  queuedInputs: QueuedTurnInput[]
  getQueuedInputs: () => QueuedTurnInput[]
  setQueuedInputs: (items: QueuedTurnInput[]) => void
  request: TypedAppServerRequestApi['sendRequest']
}

export interface ComposerRuntime {
  queue?: ComposerQueue
  turns: ConversationTurn[]
  running: boolean
  interrupting: boolean
  onStop: () => void
  contextUsage: ContextUsage | null
  showsProviderUsage: boolean
}

const NO_QUEUED_INPUTS: QueuedTurnInput[] = []
const NO_TURNS: ConversationTurn[] = []

export function useComposerRunState(threadId: string, external: boolean, runtime: ComposerRuntime | undefined) {
  const turns = useConversationStore((s) => external ? runtime?.turns ?? NO_TURNS : s.turns)
  const turnStatus = useConversationStore((s) => external ? (runtime?.running ? 'running' : 'idle') : s.turnStatus)
  const activeTurnId = useConversationStore((s) => external ? runtime?.queue?.activeTurnId ?? null : s.activeTurnId)
  const pendingMessage = useConversationStore((s) => external ? null : s.pendingMessage)
  const queuedInputs = useConversationStore((s) => external ? runtime?.queue?.queuedInputs ?? NO_QUEUED_INPUTS : s.queuedInputs)
  const stopping = useConversationStore((s) => external ? runtime?.interrupting === true : s.interruptingTurnId != null)
  const compacting = useConversationStore((s) => external ? runtime?.queue?.compacting === true : s.maintenanceKind === 'compacting')
  const followUpPreference = useComposerPreferencesStore((state) => state.followUpQueueMode)

  const conversation = external ? undefined : getThreadConversation(threadId) ?? useConversationStore
  const queue: ComposerQueue | undefined = conversation ? {
    threadId,
    activeTurnId,
    compacting,
    queuedInputs,
    getQueuedInputs: () => conversation.getState().queuedInputs,
    setQueuedInputs: conversation.getState().setQueuedInputs,
    request: captureThreadConnection(threadId).request
  } : runtime?.queue
  const visibleQueuedInputs = useMemo(() => queuedInputs.filter(isVisibleQueuedInput), [queuedInputs])
  const isRunning = turnStatus === 'running' && !compacting
  return {
    turns,
    turnStatus,
    activeTurnId,
    visiblePendingMessage: pendingMessage,
    visibleQueuedInputs,
    stopping,
    isRunning,
    isWaitingApproval: turnStatus === 'waitingApproval',
    isWaitingInput: turnStatus === 'waitingInput',
    isMaintenanceActive: compacting,
    isBusyForInput: isRunning || compacting,
    queue,
    queuePaused: turnStatus === 'idle' && !compacting && visibleQueuedInputs.length > 0
      && (queue?.paused ?? turns.at(-1)?.status === 'cancelled'),
    followUpPreference
  }
}
