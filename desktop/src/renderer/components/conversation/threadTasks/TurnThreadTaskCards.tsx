import type { JSX } from 'react'
import type { ThreadTask, ThreadTasksSnapshot } from '../../../../shared/threadTasks'
import type { ConversationItem } from '../../../types/conversation'
import { ThreadTaskOfferCard, ThreadTaskProposalCard } from './ThreadTaskCard'

export interface VisibleTurnThreadTasks {
  offers: ThreadTask[]
  proposals: ThreadTask[]
}

export function selectVisibleTurnThreadTasks(
  snapshot: ThreadTasksSnapshot | undefined,
  items: readonly ConversationItem[]
): VisibleTurnThreadTasks {
  if (!snapshot || items.length === 0) return { offers: [], proposals: [] }
  const order = items.map((item) => item.toolCallId)
  const tasks = snapshot.tasks
    .filter((task) => task.toolCallId !== undefined && order.includes(task.toolCallId))
    .sort((a, b) => order.indexOf(a.toolCallId) - order.indexOf(b.toolCallId))
  return {
    offers: tasks.filter((task) => task.kind === 'offer' && task.state !== 'started'),
    proposals: tasks.filter((task) => task.kind === 'proposal')
  }
}

export function TurnThreadTaskCards({ offers, proposals }: VisibleTurnThreadTasks): JSX.Element | null {
  if (offers.length === 0 && proposals.length === 0) return null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      {offers.map((task) => <ThreadTaskOfferCard key={task.id} task={task} />)}
      {proposals.length > 0 ? <ThreadTaskProposalCard tasks={proposals} /> : null}
    </div>
  )
}
