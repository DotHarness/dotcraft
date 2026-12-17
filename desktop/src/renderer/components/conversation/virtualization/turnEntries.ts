import type { ConversationTurn } from '../../../types/conversation'
import { getTurnContextHandoff } from '../../../types/contextHandoff'
import { isVisibleUserMessage } from '../../../utils/visibleUserMessage'
import type { ResponsePlacement } from '../responseRuns'
import type { TurnVirtualEntry } from './turnVirtualLayout'

export type RenderedTurnEntry = TurnVirtualEntry & ({ gapId: number } | {
  gapId?: undefined
  turn: ConversationTurn
  idx: number
  leadingTurns: readonly ConversationTurn[]
  absorbed: boolean
})

export function buildTurnEntries(
  turns: readonly ConversationTurn[],
  visible: ReadonlySet<string>,
  responses: ReadonlyMap<string, ResponsePlacement>,
  gaps: ReadonlyMap<string, number>
): RenderedTurnEntry[] {
  const entries: RenderedTurnEntry[] = []
  for (const [idx, turn] of turns.entries()) {
    const gapId = gaps.get(turn.id)
    if (gapId !== undefined) {
      entries.push({ key: `gap:${gapId}`, turnId: turn.id, gapId, estimatedHeightPx: 144 })
    }
    const response = responses.get(turn.id)
    if (!visible.has(turn.id) || !response) continue
    const opening = turn.items.find(isVisibleUserMessage)
    if (response.absorbed && !opening && !getTurnContextHandoff(turn)) continue
    const submission = opening?.clientUserMessageId
    const previous = entries.at(-1)
    const adjacent = previous && previous.gapId === undefined && previous.absorbed
    entries.push({
      key: submission ? `submission-${submission}` : turn.id,
      turnId: turn.id, turn, idx,
      leadingTurns: response.leading,
      absorbed: response.absorbed,
      gapBeforePx: response.leading.length ? 16 : opening ? (adjacent ? 8 : 32) : undefined
    })
  }
  return entries
}
