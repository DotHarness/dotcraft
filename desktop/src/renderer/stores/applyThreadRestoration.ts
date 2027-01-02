import type { ClientRequestMethods } from '@dotcraft/sdk/contracts'
import { getThreadConversation } from './conversationStore'
import { getThreadHistory, restartThreadHistory } from './threadHistoryStore'
import { useThreadStore } from './threadStore'
import type { Thread, Turn } from '../types/thread'
import { wireTurnToConversationTurn } from '../types/conversation'
import { runtimeSnapshotFromThread } from '../utils/threadRuntime'
import { normalizeRemoteFileTransferProgress } from '../utils/remoteToolHostDisplay'
import { mergeRestoredTurns } from './turnItemsHydration'
import { isResumableGoalStatus } from '../utils/threadGoal'
import { modelSettingsFromConfiguration } from '../utils/turnModelSettings'

export type ThreadResumeResult = ClientRequestMethods['thread/resume']['result']

export function applyThreadRestoration(
  result: ThreadResumeResult,
  options: {
    background?: boolean
    reusedTurnsPage?: { turns: Turn[]; nextCursor: string | null }
  } = {}
): void {
  const thread = result.thread as unknown as Thread
  const threadId = thread.id
  const store = getThreadConversation(threadId)
  if (!store) return
  const current = result.currentState
  const rawTurns = result.initialTurnsPage
    ? [...(result.initialTurnsPage.data ?? [])].reverse()
    : [...(options.reusedTurnsPage?.turns ?? [])]
  const toolArguments = current.toolArguments
  const toolProgress = current.toolProgress
  const hasToolOverlay = (toolArguments != null && Object.keys(toolArguments).length > 0)
    || (toolProgress != null && Object.keys(toolProgress).length > 0)
  const runtime = runtimeSnapshotFromThread(thread)
  const existingTurns = store.getState().turns
  const snapshotTurns = rawTurns.map(turn => wireTurnToConversationTurn(turn as unknown as Record<string, unknown>))
  const preservePreviewHistory = Boolean(options.reusedTurnsPage)
    && snapshotTurns.length > 0
    && existingTurns.length >= snapshotTurns.length
    && getThreadHistory(threadId)?.getState().headLoaded === true
    && snapshotTurns.every((turn, index) =>
      existingTurns[existingTurns.length - snapshotTurns.length + index]?.id === turn.id
    )
  const mergedHead = mergeRestoredTurns(existingTurns, snapshotTurns)
  const mergedTurns = preservePreviewHistory
    ? [...existingTurns.slice(0, existingTurns.length - snapshotTurns.length), ...mergedHead]
    : mergedHead
  const restoredEffort = thread.configuration != null
    ? (modelSettingsFromConfiguration(thread.configuration).reasoning?.effort ?? null)
    : undefined
  const turns = restoredEffort !== undefined
    ? mergedTurns.map(turn => (
        turn.id === current.turnId
        && (turn.status === 'running' || turn.status === 'waitingApproval' || turn.status === 'waitingInput')
        && turn.reasoningEffort === undefined
          ? { ...turn, reasoningEffort: restoredEffort }
          : turn
      ))
    : mergedTurns
  const activeTurn = turns.find(turn => turn.id === current.turnId)
  const active = activeTurn?.status === 'running'
    || activeTurn?.status === 'waitingApproval'
    || activeTurn?.status === 'waitingInput'
  const liveItem = active ? snapshotTurns.find(turn => turn.id === current.turnId)?.items.findLast(item =>
    item.status !== 'completed' && (item.type === 'agentMessage' || item.type === 'reasoningContent')
    && activeTurn?.items.find(candidate => candidate.id === item.id)?.status !== 'completed') : undefined
  const pending = new Set(current.pendingRequests.map(request => request.requestId))
  const threads = useThreadStore.getState()
  const approvals = threads.consumeParkedApprovals(threadId).filter(request =>
    pending.has(String(request.rawParams.requestId)))
  const input = threads.consumeParkedUserInput(threadId)
  for (const request of approvals) threads.parkApproval(threadId, request)
  if (input && pending.has(String(input.rawParams.requestId))) threads.parkUserInput(threadId, input)

  if (!preservePreviewHistory) {
    restartThreadHistory(
      threadId,
      turns,
      result.initialTurnsPage ? (result.initialTurnsPage.nextCursor ?? null) : (options.reusedTurnsPage?.nextCursor ?? null)
    )
  }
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
