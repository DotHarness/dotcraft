import type { ReactNode } from 'react'
import type { ConversationItem } from '../../../types/conversation'
import { TurnActivityFold, type TurnActivityDisclosureState } from '../TurnActivitySummary'
import type { ActivityTimelineEntry } from '../turnActivityTimeline'
import { ActivityWindows } from './ActivityWindows'
import styles from './ActivityWindows.module.css'

type ConversationNodeKind = 'assistant' | 'tool' | 'user' | 'other'

export interface ConversationRenderNode {
  key: string
  kind: ConversationNodeKind
  lastKind?: ConversationNodeKind
  turnId?: string
  openingWake?: true
  activity?: ConversationItem[]
  node: ReactNode
}

function flowItem(entry: ConversationRenderNode, previous?: ConversationNodeKind): JSX.Element {
  const marginTop = previous === 'tool' && entry.kind === 'tool'
    ? 'var(--conversation-tool-run-gap)'
    : previous ? 'var(--conversation-tool-assistant-gap)' : undefined

  return (
    <div
      key={entry.key}
      data-testid="conversation-flow-item"
      data-kind={entry.kind}
      data-turn-id={entry.turnId}
      className={entry.kind === 'user' ? styles.flow : undefined}
      style={{ marginTop }}
    >
      {entry.node}
    </div>
  )
}

export function ConversationNodeFlow({ nodes }: { nodes: ConversationRenderNode[] }): JSX.Element | null {
  if (!nodes.length) return null
  const rows = nodes.map((entry, index) => ({
    key: entry.key,
    activity: entry.activity,
    node: flowItem(entry, nodes[index - 1]?.kind)
  }))
  return (
    <div className={styles.flow}>
      <ActivityWindows rows={rows} />
    </div>
  )
}

export function renderFoldableTimeline(
  state: TurnActivityDisclosureState,
  timeline: ActivityTimelineEntry<ConversationRenderNode>[]
): ReactNode {
  return timeline.map(entry => entry.kind === 'pinned' ? flowItem(entry.node, 'tool') : (
    <TurnActivityFold key={entry.key} open={state.open} mounted={state.mounted}>
      <ConversationNodeFlow nodes={entry.nodes} />
    </TurnActivityFold>
  ))
}
