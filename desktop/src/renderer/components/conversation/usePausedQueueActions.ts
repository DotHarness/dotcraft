import { useT } from '../../contexts/LocaleContext'
import { addToast } from '../../stores/toastStore'
import { useChoiceDialog } from '../ui/ConfirmDialog'
import type { ComposerQueue } from './useComposerRunState'

export function usePausedQueueActions(queue: ComposerQueue | undefined, remove: (id: string) => Promise<void>) {
  const choose = useChoiceDialog()
  const t = useT()

  async function startQueued(queuedInputId?: string): Promise<void> {
    if (!queue) return
    try {
      await queue.request('turn/queue/start', { threadId: queue.threadId, queuedInputId })
    } catch (err) {
      addToast(t('composer.queueStartFailed', { error: err instanceof Error ? err.message : String(err) }), 'error')
    }
  }

  async function confirmPausedSubmission(): Promise<boolean> {
    if (!queue) return true
    const userEntries = queue.getQueuedInputs().filter((item) => !item.triggerKind)
    const choice = await choose({
      title: t('composer.pausedQueueSubmit.title'),
      message: t('composer.pausedQueueSubmit.description', { count: userEntries.length }),
      confirmLabel: t('composer.pausedQueueSubmit.send'),
      alternateLabel: t('composer.pausedQueueSubmit.clear'),
      cancelLabel: t('common.cancel')
    })
    if (choice === 'alternate') {
      for (const item of userEntries) await remove(item.id)
    }
    return choice !== 'cancel'
  }

  return {
    resumeQueue: () => startQueued(),
    sendQueuedNow: (id: string) => startQueued(id),
    confirmPausedSubmission
  }
}
