import { useEffect } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { trackLinkedChats, useLinkedChatsStore } from '../../stores/linkedChatsStore'
import { useThreadStore } from '../../stores/threadStore'
import { addToast } from '../../stores/toastStore'
import type { ThreadSummary } from '../../types/thread'
import { buildComposerInputParts } from '../../utils/composeInputParts'
import { isSubAgentThread } from '../../utils/subAgentThreads'
import { formatThreadMention, splitThreadMentions, threadMentionTitle } from '../../utils/threadReferences'
import type { ContextMenuItem } from '../ui/ContextMenu'
import { ConductorIcon } from './ConductorIcon'
import { isAllProjectsConductor, type OwnedThreadRecord } from '../../../shared/ownedThreads'
import { conductorLabel } from './ConductorControls'
import { useConductors } from './conductorThread'

export function useConductorFollowItem(thread: ThreadSummary, projectId: string): ContextMenuItem | null {
  const t = useT()
  const conductors = useConductors()
  const conductorIds = conductors.map((record) => record.threadId).join('\n')
  useEffect(() => {
    const stops = conductorIds.split('\n').filter(Boolean).map(trackLinkedChats)
    return () => stops.forEach((stop) => stop())
  }, [conductorIds])
  const followed = useLinkedChatsStore((state) => conductors
    .some((record) => state.byParent[record.threadId]?.some((chat) => chat.threadId === thread.id)))
  if (followed || isSubAgentThread(thread)) return null
  const targets = conductors.filter((record) => !record.paused && (isAllProjectsConductor(record) || record.scope?.projectIds.includes(projectId)))
  if (targets.length === 0) return null

  async function requestFollow(target: OwnedThreadRecord): Promise<void> {
    const { threadId } = target
    const text = t('conductor.followRequest', { chat: formatThreadMention(thread.id, threadMentionTitle(thread), projectId) })
    const { inputParts } = buildComposerInputParts({ text, threadId, segments: splitThreadMentions(text) })
    try {
      await window.api.threadTasks.sendOwned({ threadId, input: inputParts })
      if (useThreadStore.getState().activeThreadId !== threadId) addToast(t('conductor.followSent'), 'success')
    } catch (error) {
      addToast(t('conductor.followFailed', { error: error instanceof Error ? error.message : String(error) }), 'error')
    }
  }

  const icon = <ConductorIcon size={14} aria-hidden />
  if (targets.length === 1) {
    return { label: t('conductor.follow'), icon, onClick: () => void requestFollow(targets[0]!) }
  }
  return {
    label: t('conductor.follow'),
    icon,
    onClick: () => {},
    submenu: targets.map((target) => ({ label: conductorLabel(target, t), onClick: () => void requestFollow(target) }))
  }
}
