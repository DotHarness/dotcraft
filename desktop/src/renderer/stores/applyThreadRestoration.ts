import type { ClientRequestMethods } from '@dotcraft/sdk/contracts'
import { getThreadConversation } from './conversationStore'
import { restartThreadHistory } from './threadHistoryStore'
import { useThreadStore } from './threadStore'
import type { Thread } from '../types/thread'
import { wireTurnToConversationTurn, type ConversationTurn } from '../types/conversation'
import { runtimeSnapshotFromThread } from '../utils/threadRuntime'
import { normalizeRemoteFileTransferProgress } from '../utils/remoteToolHostDisplay'
import { mergeRestoredTurns } from './turnItemsHydration'
import { isResumableGoalStatus } from '../utils/threadGoal'
import { modelSettingsFromConfiguration } from '../utils/turnModelSettings'

export type ThreadResumeResult = ClientRequestMethods['thread/resume']['result']

export interface ReusedPreviewTurns {
  wireTurnsSignature: string
  appliedTurns: ConversationTurn[]
}

export function applyThreadRestoration(
  result: ThreadResumeResult,
  options: { background?: boolean; reusedPreview?: ReusedPreviewTurns } = {}
): void {
  const thread = result.thread as unknown as Thread
  const threadId = thread.id
  const store = getThreadConversation(threadId)
  if (!store) return
  const current = result.currentState
  const rawTurns = [...(result.initialTurnsPage?.data ?? [])].reverse()
  const toolArguments = current.toolArguments
  const toolProgress = current.toolProgress
  const hasToolOverlay = (toolArguments != null && Object.keys(toolArguments).length > 0)
    || (toolProgress != null && Object.keys(toolProgress).length > 0)
  const runtime = runtimeSnapshotFromThread(thread)
  const isLiveRuntime = runtime.running || runtime.waitingOnApproval || runtime.waitingOnInput
  const canReusePreview = !hasToolOverlay
    && !isLiveRuntime
    && options.reusedPreview != null
    && store.getState().turns === options.reusedPreview.appliedTurns
    && JSON.stringify(rawTurns) === options.reusedPreview.wireTurnsSignature

  let turns: ConversationTurn[]
  let liveItem: ConversationTurn['items'][number] | undefined
  if (canReusePreview) {
    turns = options.reusedPreview!.appliedTurns
  } else {
    const snapshotTurns = rawTurns.map(turn => wireTurnToConversationTurn(turn as unknown as Record<string, unknown>))
    const mergedTurns = mergeRestoredTurns(store.getState().turns, snapshotTurns)
    const restoredEffort = thread.configuration != null
      ? (modelSettingsFromConfiguration(thread.configuration).reasoning?.effort ?? null)
      : undefined
    turns = restoredEffort !== undefined
      ? mergedTurns.map(turn => (
          turn.id === current.turnId
          && (turn.status === 'running' || turn.status === 'waitingApproval' || turn.status === 'waitingInput')
          && turn.reasoningEffort === undefined
            ? { ...turn, reasoningEffort: restoredEffort }
            : turn
        ))
      : mergedTurns
    const activeTurnForLive = turns.find(turn => turn.id === current.turnId)
    const active = activeTurnForLive?.status === 'running'
      || activeTurnForLive?.status === 'waitingApproval'
      || activeTurnForLive?.status === 'waitingInput'
    liveItem = active ? snapshotTurns.find(turn => turn.id === current.turnId)?.items.findLast(item =>
      item.status !== 'completed' && (item.type === 'agentMessage' || item.type === 'reasoningContent')
      && activeTurnForLive?.items.find(candidate => candidate.id === item.id)?.status !== 'completed') : undefined
  }
  const pending = new Set(current.pendingRequests.map(request => request.requestId))
  const threads = useThreadStore.getState()
  const approvals = threads.consumeParkedApprovals(threadId).filter(request =>
    pending.has(String(request.rawParams.requestId)))
  const input = threads.consumeParkedUserInput(threadId)
  for (const request of approvals) threads.parkApproval(threadId, request)
  if (input && pending.has(String(input.rawParams.requestId))) threads.parkUserInput(threadId, input)

  restartThreadHistory(threadId, turns, result.initialTurnsPage?.nextCursor ?? null)
  const activeTurn = turns.find(turn => turn.id === current.turnId)
  if (!canReusePreview) {
    const hasOverlay = liveItem != null || hasToolOverlay
    const overlaidTurns = hasOverlay
      ? turns.map(turn => {
          let turnChanged = false
          const items = turn.items.map(item => {
            const isLive = item.id === liveItem?.id && item.status !== 'streaming'
            const argumentsPreview = toolArguments?.[item.id]
            const progress = toolProgress?.[item.id]
            if (!isLive && argumentsPreview == null && !progress) return item
            turnChanged = true
            return {
              ...item,
              ...(isLive ? { status: 'streaming' as const } : {}),
              ...(argumentsPreview != null ? { argumentsPreview } : {}),
              ...(progress ? { transferProgress: normalizeRemoteFileTransferProgress(progress.progress) ?? undefined } : {})
            }
          })
          return turnChanged ? { ...turn, items } : turn
        })
      : turns
    store.getState().setTurns(overlaidTurns)
  }
  const old = store.getState()
  const pendingApprovals = old.pendingApprovals.filter(request => pending.has(request.requestId))
  store.setState({
    threadMode: thread.configuration?.mode === 'plan' ? 'plan' : 'agent',
    restoredPlanTurnId: current.planTurnId ?? null,
    plan: thread.plan ?? null,
    queuedInputs: thread.queuedInputs ?? [],
    turnStatus: runtime.waitingOnApproval ? 'waitingApproval'
      : runtime.waitingOnInput ? 'waitingInput'
        : runtime.running ? 'running' : 'idle',
    activeTurnId: runtime.running || runtime.waitingOnApproval || runtime.waitingOnInput
      ? current.turnId ?? null : null,
    turnStartedAt: activeTurn ? Date.parse(activeTurn.startedAt) : null,
    pendingApprovals,
    pendingApproval: pendingApprovals[0] ?? null,
    pendingUserInput: old.pendingUserInput && pending.has(old.pendingUserInput.requestId) ? old.pendingUserInput : null,
    activeItemId: liveItem?.id ?? null,
    streamingMessage: liveItem?.type === 'agentMessage' ? liveItem.text ?? '' : '',
    streamingReasoning: liveItem?.type === 'reasoningContent' ? liveItem.reasoning ?? '' : ''
  })
  store.getState().setContextUsage(thread.contextUsage ?? null)
  store.getState().setMaintenanceKind(runtime.maintenanceKind)
  if (current.turnId && current.diff != null) {
    store.getState().onTurnDiffUpdated({ turnId: current.turnId, diff: current.diff })
  }
  if (!options.background) {
    threads.upsertThreads([thread])
    threads.setActiveThread({ ...thread, turns: [] })
  }
  if (thread.goal && isResumableGoalStatus(thread.goal.status)) {
    threads.markGoalResumePrompt(threadId, thread.goal.updatedAt)
  }
  threads.applyRuntimeSnapshot(threadId, runtime, {
    isDesktopOrigin: thread.originChannel?.toLowerCase() === 'dotcraft-desktop'
  })
}
