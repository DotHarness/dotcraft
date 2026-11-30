import { useState } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { useConnectionStore } from '../../stores/connectionStore'
import { canForkThread, canForkWorktree, runThreadFork, type ThreadForkMode } from '../../utils/threadFork'
import { ForkChoiceDialog } from './ForkChoiceDialog'

interface MessageForkTarget {
  threadId?: string
  turnId?: string
  itemId?: string
  /** The latest turn forks straight to local; earlier turns ask local or worktree. */
  isLastTurn: boolean
  readOnly?: boolean
}

export function useMessageFork({ threadId, turnId, itemId, isLastTurn, readOnly = false }: MessageForkTarget): {
  available: boolean
  fork: () => void
  dialog: JSX.Element | null
} {
  const t = useT()
  const capabilities = useConnectionStore((s) => s.capabilities)
  const [choosing, setChoosing] = useState(false)
  const worktreeAvailable = canForkWorktree(capabilities)

  function forkInto(mode: ThreadForkMode): void {
    if (!threadId || !turnId) return
    void runThreadFork({
      threadId,
      mode,
      forkPoint: { turnId, ...(itemId ? { itemId } : {}), position: 'after' },
      t
    })
  }

  return {
    available: !readOnly && canForkThread(capabilities) && Boolean(threadId && turnId),
    fork: () => {
      if (!threadId || !turnId) return
      if (isLastTurn || !worktreeAvailable) forkInto('local')
      else setChoosing(true)
    },
    dialog: choosing ? (
      <ForkChoiceDialog
        onChoose={(mode) => {
          setChoosing(false)
          forkInto(mode)
        }}
        onCancel={() => setChoosing(false)}
      />
    ) : null
  }
}
