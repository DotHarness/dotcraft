import { memo, useCallback } from 'react'
import { useComputerSelector } from '../../app-state/SessionContext'
import type { ComputerState } from '../../core/state'
import { StatusPopover } from './StatusPopover'

export const ChatStatus = memo(function ChatStatus({
  open,
  chatKey,
  threadId,
  projectId,
  providerId,
  folder,
  onClose,
}: {
  open: boolean
  chatKey: string
  threadId: string
  projectId: string
  providerId: string | null
  folder: string | null
  onClose: () => void
}) {
  const selectContext = useCallback((state: ComputerState) => state.details[chatKey]?.context ?? null, [chatKey])
  const selectUsage = useCallback(
    (state: ComputerState) => (open && providerId ? (state.models[projectId]?.usage[providerId] ?? null) : null),
    [open, providerId, projectId],
  )
  const context = useComputerSelector(selectContext)
  const usage = useComputerSelector(selectUsage)
  const computer = useComputerSelector((state) => state.computer.name)
  return (
    <StatusPopover visible={open} computer={computer} chatId={threadId} folder={folder} context={context} usage={usage} onClose={onClose} />
  )
})
