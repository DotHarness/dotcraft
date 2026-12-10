import { useT } from '../../contexts/LocaleContext'
import { useIsLinkedChat } from '../../stores/linkedChatsStore'
import { useThreadStore } from '../../stores/threadStore'
import { addToast } from '../../stores/toastStore'
import type { ThreadSummary } from '../../types/thread'
import { buildComposerInputParts } from '../../utils/composeInputParts'
import { isSubAgentThread } from '../../utils/subAgentThreads'
import { formatThreadMention, splitThreadMentions, threadMentionTitle } from '../../utils/threadReferences'
import type { ContextMenuItem } from '../ui/ContextMenu'
import { ConductorIcon } from './ConductorIcon'
import { useConductor } from './conductorThread'

export function useConductorFollowItem(thread: ThreadSummary, projectId: string): ContextMenuItem | null {
  const t = useT()
  const conductor = useConductor()
  const followed = useIsLinkedChat(conductor?.threadId, thread.id)
  if (!conductor || conductor.paused || followed || isSubAgentThread(thread)) return null

  const { threadId } = conductor
  async function requestFollow(): Promise<void> {
    const text = t('conductor.followRequest', { chat: formatThreadMention(thread.id, threadMentionTitle(thread), projectId) })
    const { inputParts } = buildComposerInputParts({ text, threadId, segments: splitThreadMentions(text) })
    try {
      await window.api.threadTasks.sendOwned({ threadId, input: inputParts })
      if (useThreadStore.getState().activeThreadId !== threadId) addToast(t('conductor.followSent'), 'success')
    } catch (error) {
      addToast(t('conductor.followFailed', { error: error instanceof Error ? error.message : String(error) }), 'error')
    }
  }

  return {
    label: t('conductor.follow'),
    icon: <ConductorIcon size={14} aria-hidden />,
    onClick: () => void requestFollow()
  }
}
