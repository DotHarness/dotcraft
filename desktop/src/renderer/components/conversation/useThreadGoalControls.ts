import { useCallback, useState } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { addToast } from '../../stores/toastStore'
import { useThreadStore } from '../../stores/threadStore'
import type { ThreadGoal } from '../../types/thread'
import { extractGoal, isResumableGoalStatus, type GoalSlashCommand } from '../../utils/threadGoal'
import { captureComposerAttachmentTarget, type ComposerAttachmentTarget } from '../../utils/prepareComposerAttachments'
import type { GoalRailBusyAction } from './ThreadGoalRail'

interface PendingGoalReplacement {
  nextObjective: string
  onConfirm: () => Promise<void>
}

interface UseThreadGoalControlsParams {
  threadId: string
  canUseThreadGoals: boolean
}

export function useThreadGoalControls({
  threadId,
  canUseThreadGoals
}: UseThreadGoalControlsParams) {
  const t = useT()
  const currentGoal = useThreadStore((s) => s.goalSnapshots.get(threadId) ?? null)
  const pendingResumeUpdatedAt = useThreadStore((s) => s.pendingGoalResumePrompts.get(threadId))
  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const [goalBusyAction, setGoalBusyAction] = useState<GoalRailBusyAction>(null)
  const [pendingReplacement, setPendingReplacement] = useState<PendingGoalReplacement | null>(null)

  const showGoalUnavailable = useCallback((): void => {
    addToast(t('goal.toast.unsupported'), 'warning')
  }, [t])

  const ensureCurrentGoal = useCallback(
    async (target = captureComposerAttachmentTarget(threadId)): Promise<ThreadGoal | null> => {
      const cached = useThreadStore.getState().goalSnapshots.get(threadId) ?? null
      if (cached) return cached
      const raw = await target.request('thread/goal/get', { threadId })
      const goal = extractGoal(raw)
      if (goal) {
        useThreadStore.getState().setThreadGoal(goal)
      } else {
        useThreadStore.getState().clearThreadGoal(threadId)
      }
      return goal
    },
    [threadId]
  )

  const commitGoalObjective = useCallback(
    async (
      objective: string,
      target: ComposerAttachmentTarget = captureComposerAttachmentTarget(threadId),
      action: GoalRailBusyAction = 'edit'
    ): Promise<boolean> => {
      const trimmedObjective = objective.trim()
      setGoalBusyAction(action)
      try {
        const result = await target.request('thread/goal/set', {
          threadId,
          objective: trimmedObjective
        })
        const goal = extractGoal(result)
        if (goal) {
          useThreadStore.getState().setThreadGoal(goal)
        }
        return true
      } catch (err) {
        addToast(t('goal.toast.updateFailed', { error: err instanceof Error ? err.message : String(err) }), 'error')
        return false
      } finally {
        setGoalBusyAction(null)
      }
    },
    [t, threadId]
  )

  const needsReplaceConfirmation = useCallback(
    async (objective: string, target = captureComposerAttachmentTarget(threadId)): Promise<boolean> => {
      const existing = await ensureCurrentGoal(target)
      const trimmed = objective.trim()
      return existing != null && existing.status !== 'complete' && existing.objective.trim() !== trimmed
    },
    [ensureCurrentGoal, threadId]
  )

  const requestReplaceConfirmation = useCallback((nextObjective: string, onConfirm: () => Promise<void>): void => {
    setPendingReplacement({ nextObjective, onConfirm })
  }, [])

  const confirmPendingReplacement = useCallback((): void => {
    const pending = pendingReplacement
    if (!pending) return
    setPendingReplacement(null)
    void pending.onConfirm()
  }, [pendingReplacement])

  const cancelPendingReplacement = useCallback((): void => {
    setPendingReplacement(null)
  }, [])

  const setGoalObjectiveWithConfirm = useCallback(
    async (objective: string, target = captureComposerAttachmentTarget(threadId)): Promise<boolean> => {
      if (!canUseThreadGoals) {
        showGoalUnavailable()
        return false
      }
      const trimmedObjective = objective.trim()
      if (!trimmedObjective) {
        addToast(t('goal.toast.emptyObjective'), 'warning')
        return false
      }
      try {
        if (await needsReplaceConfirmation(trimmedObjective, target)) {
          requestReplaceConfirmation(trimmedObjective, async () => {
            await commitGoalObjective(trimmedObjective, target, 'edit')
          })
          return true
        }
      } catch (err) {
        addToast(t('goal.toast.updateFailed', { error: err instanceof Error ? err.message : String(err) }), 'error')
        return false
      }
      return commitGoalObjective(trimmedObjective, target, 'edit')
    },
    [canUseThreadGoals, commitGoalObjective, needsReplaceConfirmation, requestReplaceConfirmation, showGoalUnavailable, t, threadId]
  )

  const updateGoalStatus = useCallback(
    async (status: 'active' | 'paused'): Promise<boolean> => {
      if (!canUseThreadGoals) {
        showGoalUnavailable()
        return false
      }
      setGoalBusyAction('status')
      try {
        const existing = await ensureCurrentGoal()
        if (!existing) {
          addToast(t('goal.toast.noCurrent'), 'warning')
          return false
        }
        const target = captureComposerAttachmentTarget(threadId)
        const result = await target.request('thread/goal/set', {
          threadId,
          status
        })
        const goal = extractGoal(result)
        if (goal) {
          useThreadStore.getState().setThreadGoal(goal)
        }
        if (status === 'active') {
          useThreadStore.getState().dismissGoalResumePrompt(threadId, goal?.updatedAt ?? existing.updatedAt)
        }
        return true
      } catch (err) {
        addToast(t('goal.toast.updateFailed', { error: err instanceof Error ? err.message : String(err) }), 'error')
        return false
      } finally {
        setGoalBusyAction(null)
      }
    },
    [canUseThreadGoals, ensureCurrentGoal, showGoalUnavailable, t, threadId]
  )

  const clearGoal = useCallback(async (): Promise<boolean> => {
    if (!canUseThreadGoals) {
      showGoalUnavailable()
      return false
    }
    setGoalBusyAction('clear')
    try {
      const target = captureComposerAttachmentTarget(threadId)
      await target.request('thread/goal/clear', { threadId })
      useThreadStore.getState().clearThreadGoal(threadId)
      return true
    } catch (err) {
      addToast(t('goal.toast.updateFailed', { error: err instanceof Error ? err.message : String(err) }), 'error')
      return false
    } finally {
      setGoalBusyAction(null)
    }
  }, [canUseThreadGoals, showGoalUnavailable, t, threadId])

  const openEditDialog = useCallback((): void => {
    setEditDialogOpen(true)
    void ensureCurrentGoal().catch(() => {})
  }, [ensureCurrentGoal])

  const closeEditDialog = useCallback((): void => {
    setEditDialogOpen(false)
  }, [])

  const executeGoalCommand = useCallback(
    async (command: GoalSlashCommand): Promise<boolean> => {
      if (!canUseThreadGoals) {
        showGoalUnavailable()
        return false
      }
      if (command.kind === 'show') {
        openEditDialog()
        return true
      }
      if (command.kind === 'set') return setGoalObjectiveWithConfirm(command.objective)
      if (command.kind === 'pause') return updateGoalStatus('paused')
      if (command.kind === 'resume') return updateGoalStatus('active')
      return clearGoal()
    },
    [canUseThreadGoals, clearGoal, openEditDialog, setGoalObjectiveWithConfirm, showGoalUnavailable, updateGoalStatus]
  )

  const resumePromptOpen =
    canUseThreadGoals &&
    currentGoal != null &&
    isResumableGoalStatus(currentGoal.status) &&
    pendingResumeUpdatedAt === currentGoal.updatedAt

  const dismissResumePrompt = useCallback((): void => {
    useThreadStore.getState().dismissGoalResumePrompt(threadId, currentGoal?.updatedAt)
  }, [currentGoal?.updatedAt, threadId])

  const confirmResumePrompt = useCallback((): void => {
    void updateGoalStatus('active')
  }, [updateGoalStatus])

  return {
    currentGoal,
    editDialogOpen,
    openEditDialog,
    closeEditDialog,
    goalBusyAction,
    goalBusy: goalBusyAction !== null,
    pendingReplacement,
    confirmPendingReplacement,
    cancelPendingReplacement,
    resumePromptOpen,
    dismissResumePrompt,
    confirmResumePrompt,
    showGoalUnavailable,
    ensureCurrentGoal,
    needsReplaceConfirmation,
    requestReplaceConfirmation,
    commitGoalObjective,
    updateGoalStatus,
    clearGoal,
    executeGoalCommand
  }
}
