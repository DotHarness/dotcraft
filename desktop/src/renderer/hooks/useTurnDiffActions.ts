import { useMemo } from 'react'
import type { GitApplyPatchResult } from '../../shared/gitApply'
import { useConversationStore } from '../stores/conversationStore'
import { loadFileChanges } from '../stores/fileChangeDetails'
import type { FileDiff } from '../types/toolCall'
import type { TurnFileChange } from '../types/turnDiff'
import { toWorkspaceRelativePatch } from '../utils/unifiedDiff'

export type TurnPatchOutcome = 'reverted' | 'reapplied' | 'partial' | 'failed' | 'not-git-repo'

export interface TurnDiffActions {
  revert(turnIds: readonly string[]): Promise<TurnPatchOutcome>
  reapply(turnIds: readonly string[]): Promise<TurnPatchOutcome>
}

export interface TurnDiffSource {
  loadFileChanges: typeof loadFileChanges
  rows(turnId: string): TurnFileChange[]
  setStatus(turnId: string, key: string, status: FileDiff['status']): void
}

const conversationTurnDiffs: TurnDiffSource = {
  loadFileChanges,
  rows: (turnId) => useConversationStore.getState().turnDiffs.get(turnId)?.files ?? [],
  setStatus: (turnId, key, status) => useConversationStore.getState().setTurnFileStatus(turnId, key, status)
}

export const canApplyTurnPatch = (change: TurnFileChange): boolean =>
  !change.truncated && (change.diff.deferred != null || change.patchText.length > 0)

const needsApply = (change: TurnFileChange, reverse: boolean): boolean =>
  canApplyTurnPatch(change) && change.diff.status !== (reverse ? 'reverted' : 'written')

export function useTurnDiffActions(
  workspacePath: string,
  source: TurnDiffSource = conversationTurnDiffs
): TurnDiffActions {
  return useMemo(() => {
    async function apply(change: TurnFileChange, reverse: boolean): Promise<GitApplyPatchResult> {
      const result = await window.api.git
        .applyPatch(workspacePath, toWorkspaceRelativePatch(change.patchText, workspacePath), { reverse })
        .catch((error: unknown): GitApplyPatchResult => ({
          ok: false,
          code: 'apply-failed',
          message: error instanceof Error ? error.message : String(error)
        }))
      if (result.ok) source.setStatus(change.turnId, change.key, reverse ? 'reverted' : 'written')
      return result
    }

    async function applyTurns(turnIds: readonly string[], reverse: boolean): Promise<TurnPatchOutcome> {
      const applicable = () => turnIds.flatMap((id) => source.rows(id)).filter((row) => needsApply(row, reverse))
      let pending = applicable()
      const deferred = pending.flatMap(row => row.diff.deferred ?? [])
      if (deferred.length) {
        try {
          await source.loadFileChanges(deferred)
        } catch {
          return 'failed'
        }
        pending = applicable()
        if (!pending.length || pending.some(row => row.diff.deferred)) return 'failed'
      }
      if (reverse) pending.reverse()
      for (const [done, row] of pending.entries()) {
        const result = await apply(row, reverse)
        if (result.ok) continue
        if (result.code === 'not-git-repo') return 'not-git-repo'
        return done > 0 ? 'partial' : 'failed'
      }
      return reverse ? 'reverted' : 'reapplied'
    }

    return {
      revert: (turnIds) => applyTurns(turnIds, true),
      reapply: (turnIds) => applyTurns(turnIds, false)
    }
  }, [workspacePath, source])
}
