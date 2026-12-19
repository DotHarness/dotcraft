import type { FollowUpQueueMode } from '../../../shared/desktopSettings'
import { useT } from '../../contexts/LocaleContext'
import { useAsyncQuestionStore } from '../../stores/asyncQuestionStore'
import { addToast } from '../../stores/toastStore'
import type { QueuedTurnInput } from '../../types/conversation'
import { asyncQuestionStoreKey, parseAsyncQuestionReply } from '../../utils/asyncQuestions'
import { buildComposerInputParts } from '../../utils/composeInputParts'
import { sendComposerFollowUp } from '../../utils/composerFollowUp'
import { queuedInputToComposerDraft, type ComposerDraftSnapshot } from '../../utils/composerHistory'
import { openSideChat } from '../../utils/sideChat'
import { markUserMessageSent } from '../../utils/userMessageEntrance'
import { mergeVisibleQueueOrder } from '../../utils/visibleUserMessage'
import type { ComposerQueue } from './useComposerRunState'
import { usePausedQueueActions } from './usePausedQueueActions'
import { useQueuedInputEditing } from './useQueuedInputEditing'

export function useComposerQueue({
  queue, paused, running, preference, identityWorkspacePath, canOpenSideChat,
  applyDraft, restoreDraft, onOptimisticEcho
}: {
  queue?: ComposerQueue
  paused: boolean
  running: boolean
  preference: FollowUpQueueMode
  identityWorkspacePath?: string
  canOpenSideChat: boolean
  applyDraft: (draft: ComposerDraftSnapshot) => void
  restoreDraft: (draft: ComposerDraftSnapshot) => void
  onOptimisticEcho?: () => void
}) {
  const t = useT()

  async function remove(id: string): Promise<void> {
    if (!queue) return
    const { threadId, request } = queue
    const removed = queue.getQueuedInputs().find((item) => item.id === id)
    const result = await request('turn/queue/remove', { threadId, queuedInputId: id })
    queue.setQueuedInputs((result.queuedInputs ?? []) as QueuedTurnInput[])
    const replies = parseAsyncQuestionReply(removed?.displayText)
    if (replies) {
      useAsyncQuestionStore.getState().unmarkSubmitted(
        replies.map((reply) => asyncQuestionStoreKey(threadId, reply.questionItemId))
      )
    }
  }

  async function reorder(orderedQueuedInputIds: string[]): Promise<void> {
    if (!queue) return
    const { threadId, request } = queue
    const previous = queue.getQueuedInputs()
    const byId = new Map(previous.map((item) => [item.id, item]))
    const optimistic = orderedQueuedInputIds.map((id) => byId.get(id)).filter((item) => item !== undefined)
    if (optimistic.length !== previous.length) return
    queue.setQueuedInputs(optimistic)
    try {
      const result = await request('turn/queue/reorder', { threadId, orderedQueuedInputIds })
      queue.setQueuedInputs((result.queuedInputs ?? []) as QueuedTurnInput[])
    } catch (err) {
      queue.setQueuedInputs(previous)
      addToast(t('composer.queueReorderFailed', { error: err instanceof Error ? err.message : String(err) }), 'error')
    }
  }

  async function steer(queuedInputId: string): Promise<void> {
    if (!queue) return
    const { threadId, activeTurnId, request } = queue
    const item = queue.getQueuedInputs().find((entry) => entry.id === queuedInputId)
    if (!item) return
    const status = item.status === 'guidancePending' ? 'queued' : 'guidancePending'
    const expectedTurnId = status === 'queued' ? item.readyAfterTurnId ?? activeTurnId : activeTurnId
    if (!expectedTurnId) return
    const result = await request('turn/queue/update', { threadId, expectedTurnId, queuedInputId, status })
    queue.setQueuedInputs((result.queuedInputs ?? []) as QueuedTurnInput[])
  }

  async function sendInSideChat(id: string): Promise<void> {
    if (!queue || !canOpenSideChat) return
    const item = queue.getQueuedInputs().find((entry) => entry.id === id)
    if (!item || item.status !== 'queued') return
    const draft = await queuedInputToComposerDraft(item)
    await remove(id)
    const key = await openSideChat(queue.threadId, t, { prompt: draft })
    if (!key) restoreDraft(draft)
  }

  const editing = useQueuedInputEditing({
    target: queue, remove, reorder, applyDraft,
    onError: (err) => addToast(t('composer.queueEditFailed', { error: err instanceof Error ? err.message : String(err) }), 'error')
  })
  const { resumeQueue, sendQueuedNow, confirmPausedSubmission } = usePausedQueueActions(queue, remove)
  const canChooseMode = running && !editing.isEditingQueuedInput
  const followUpMode = canChooseMode ? preference : 'queue'

  async function submitFollowUp(draft: ComposerDraftSnapshot, invert = false): Promise<void> {
    if (!queue) return
    const { threadId, request, activeTurnId } = queue
    const mode = invert && canChooseMode
      ? (followUpMode === 'steer' ? 'queue' : 'steer')
      : followUpMode
    const { inputParts, visibleText } = buildComposerInputParts({ ...draft, threadId, text: draft.text.trim() })
    const clientUserMessageId = draft.clientUserMessageId ?? crypto.randomUUID()
    const echo: QueuedTurnInput = {
      id: `local-${clientUserMessageId}`,
      clientUserMessageId,
      threadId,
      nativeInputParts: inputParts,
      displayText: visibleText,
      status: mode === 'steer' ? 'guidancePending' : 'queued',
      createdAt: new Date().toISOString()
    }
    queue.setQueuedInputs([...queue.getQueuedInputs(), echo])
    if (mode === 'steer') {
      markUserMessageSent(clientUserMessageId)
      onOptimisticEcho?.()
    }
    try {
      const result = await sendComposerFollowUp({
        clientUserMessageId, mode, threadId, identityWorkspacePath, activeTurnId, input: inputParts, request
      })
      if (result?.queuedInputs && queue.getQueuedInputs().some((item) => item.id === echo.id)) {
        queue.setQueuedInputs(result.queuedInputs)
      }
      if (editing.isEditingQueuedInput) await editing.placeEditedSubmission(result)
    } catch (error) {
      queue.setQueuedInputs(queue.getQueuedInputs().filter((item) => item.id !== echo.id))
      throw error
    }
  }

  function reportError(error: unknown): void {
    addToast(error instanceof Error ? error.message : String(error), 'error')
  }

  return {
    followUpMode,
    submitFollowUp: queue && (running || queue.compacting) ? submitFollowUp : undefined,
    submitAnswer: queue && running ? async (text: string) => {
      await sendComposerFollowUp({
        mode: 'steer', threadId: queue.threadId, activeTurnId: queue.activeTurnId,
        input: [{ type: 'text', text }], request: queue.request
      })
    } : undefined,
    confirmPausedSubmission: paused ? confirmPausedSubmission : undefined,
    clearEditPosition: editing.clearEditPosition,
    dock: {
      paused,
      editingQueuedInputId: editing.editingQueuedInputId,
      onQueueEdit: editing.editQueuedInput,
      onQueueSteer: (id: string) => steer(id).catch(reportError),
      onQueueRemove: (id: string) => remove(id).catch(reportError),
      onQueueReorder: (ids: string[]) => queue && reorder(mergeVisibleQueueOrder(queue.getQueuedInputs(), ids)),
      onQueueSideChat: canOpenSideChat ? (id: string) => sendInSideChat(id).catch(reportError) : undefined,
      onQueueSendNow: paused ? sendQueuedNow : undefined,
      onQueueResume: paused ? resumeQueue : undefined
    }
  }
}
