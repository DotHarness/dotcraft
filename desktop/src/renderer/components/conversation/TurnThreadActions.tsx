import { memo } from 'react'
import { useConversationStore } from '../../stores/conversationStore'
import { threadActionProjectKey, turnThreadActions } from '../../utils/threadToolDisplay'
import { ThreadActionCard } from './ThreadActionCard'

interface TurnThreadActionsProps {
  turnId: string
}

export const TurnThreadActions = memo(function TurnThreadActions({ turnId }: TurnThreadActionsProps): JSX.Element | null {
  const turn = useConversationStore((s) => s.turns.find((t) => t.id === turnId))
  if (!turn) return null
  const actions = turnThreadActions(turn.items)
  if (actions.length === 0) return null

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px' }}>
      {actions.map((action) => (
        <ThreadActionCard key={JSON.stringify([action.kind, threadActionProjectKey(action), action.threadId])} action={action} />
      ))}
    </div>
  )
})
