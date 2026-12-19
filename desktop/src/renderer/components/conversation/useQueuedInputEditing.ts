import { useRef, useState } from 'react'
import type { ComposerQueue } from './useComposerRunState'
import { queuedInputToComposerDraft, type ComposerDraftSnapshot } from '../../utils/composerHistory'
import type { ComposerFollowUpResult } from '../../utils/composerFollowUp'

export interface QueuedEditPosition {
  previousId: string | null
  nextId: string | null
}

/** Moves `id` back between its former neighbors when either is still queued. */
export function placeAtQueuedEditPosition(ids: readonly string[], id: string, position: QueuedEditPosition): string[] {
  const rest = ids.filter((value) => value !== id)
  if (rest.length === ids.length) return [...ids]
  const afterPrevious = position.previousId ? rest.indexOf(position.previousId) : -1
  const index = afterPrevious >= 0
    ? afterPrevious + 1
    : position.nextId && rest.includes(position.nextId) ? rest.indexOf(position.nextId) : -1
  if (index < 0) return [...ids]
  return [...rest.slice(0, index), id, ...rest.slice(index)]
}

export function useQueuedInputEditing({ target, remove, reorder, applyDraft, onError }: {
  target?: ComposerQueue
  remove: (id: string) => Promise<void>
  reorder: (ids: string[]) => Promise<void>
  applyDraft: (draft: ComposerDraftSnapshot) => void
  onError: (error: unknown) => void
}) {
  const [editingQueuedInputId, setEditingQueuedInputId] = useState<string | null>(null)
  const [position, setPosition] = useState<QueuedEditPosition | null>(null)
  const editingRef = useRef<string | null>(null)

  async function editQueuedInput(queuedInputId: string): Promise<void> {
    if (!target || editingRef.current) return
    const queue = target.getQueuedInputs()
    const index = queue.findIndex((item) => item.id === queuedInputId)
    const queued = queue[index]
    if (!queued || (queued.status !== 'queued' && queued.status !== 'guidancePending') || queued.triggerKind || queued.sentAsGoal === true) return

    editingRef.current = queuedInputId
    setEditingQueuedInputId(queuedInputId)
    try {
      const draft = await queuedInputToComposerDraft(queued)
      await remove(queuedInputId)
      setPosition({ previousId: queue[index - 1]?.id ?? null, nextId: queue[index + 1]?.id ?? null })
      applyDraft(draft)
    } catch (err) {
      onError(err)
    } finally {
      editingRef.current = null
      setEditingQueuedInputId(null)
    }
  }

  async function placeEditedSubmission(result: ComposerFollowUpResult): Promise<void> {
    setPosition(null)
    const id = result?.queuedInput?.id
    const queuedInputs = result?.queuedInputs
    if (!position || !id || !queuedInputs) return
    const ids = queuedInputs.map((item) => item.id)
    const ordered = placeAtQueuedEditPosition(ids, id, position)
    if (ordered.every((value, index) => value === ids[index])) return
    await reorder(ordered)
  }

  return {
    editingQueuedInputId,
    isEditingQueuedInput: position !== null,
    editQueuedInput,
    placeEditedSubmission,
    clearEditPosition: () => setPosition(null)
  }
}
