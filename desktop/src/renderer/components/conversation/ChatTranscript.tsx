import { useMemo } from 'react'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { useConversationStore } from '../../stores/conversationStore'
import { isToolLikeItemType, type ConversationTurn } from '../../types/conversation'
import { buildChatEntries, type ChatGroupPart } from '../../utils/chatTranscript'
import { isToolItemLive } from '../../utils/toolCallAggregation'
import { formatActiveToolLabel } from '../../utils/toolGroupLabel'
import { AssistantMessageContent } from './AssistantMessageContent'
import { TurnFailureNotice } from './TurnFailureNotice'
import { TurnThreadActions } from './TurnThreadActions'
import { TurnWorkingLine } from './TurnWorkingLine'
import { turnThinkingLabel, type TurnThinkingLabel } from './turnThinkingStatus'
import { UserMessageBlock } from './UserMessageBlock'
import styles from './ChatTranscript.module.css'

interface ChatTranscriptProps {
  turns: readonly ConversationTurn[]
  hiddenTurnIds: ReadonlySet<string>
  gapIdBeforeTurn: ReadonlyMap<string, number>
  activeTurnId: string | null
  working: boolean
  waitingForAnswer: boolean
  streamingReasoning: string
}

/** A thread read as a messenger chat: the person's messages and the reply bubbles, with no turns. */
export function ChatTranscript({
  turns,
  hiddenTurnIds,
  gapIdBeforeTurn,
  activeTurnId,
  working,
  waitingForAnswer,
  streamingReasoning
}: ChatTranscriptProps): JSX.Element {
  const locale = useLocale()
  const activeItemId = useConversationStore((s) => s.activeItemId)
  const entries = useMemo(() => buildChatEntries(turns, hiddenTurnIds, gapIdBeforeTurn), [turns, hiddenTurnIds, gapIdBeforeTurn])
  const activeTurn = activeTurnId ? turns.find((turn) => turn.id === activeTurnId) : undefined
  const label = useWorkingLabel(activeTurn, working, waitingForAnswer, activeItemId, streamingReasoning)

  return (
    <div className={styles.chat} data-testid="chat-transcript">
      {entries.map((entry) => {
        switch (entry.kind) {
          case 'gap':
            return <div key={entry.key} className="dc-conversation-history-gap" data-history-gap={entry.gapId} aria-hidden="true" />
          case 'time':
            return <div key={entry.key} className={styles.time}>{formatChatTime(entry.at, locale)}</div>
          case 'person':
            return (
              <UserMessageBlock
                key={entry.key}
                messageId={entry.item.id}
                text={entry.item.text ?? ''}
                nativeInputParts={entry.item.nativeInputParts}
                imageDataUrls={entry.item.imageDataUrls}
                images={entry.item.images}
                createdAt={entry.item.createdAt}
                sentAsGoal={entry.item.sentAsGoal === true}
              />
            )
          case 'failure':
            return <TurnFailureNotice key={entry.key} message={entry.turn.error ?? ''} providerError={entry.turn.providerError} />
          case 'group':
            return (
              <div key={entry.key} className={styles.group}>
                {entry.parts.map((part, index) => <GroupPart key={part.key} part={part} previous={entry.parts[index - 1]} next={entry.parts[index + 1]} />)}
              </div>
            )
        }
      })}
      {activeTurn ? (
        <TurnWorkingLine
          turnId={activeTurn.id}
          working={working || waitingForAnswer}
          label={label}
          keepSpace
          afterTool={false}
          tasksThreadId={activeTurn.threadId}
        />
      ) : null}
    </div>
  )
}

function GroupPart({ part, previous, next }: { part: ChatGroupPart; previous?: ChatGroupPart; next?: ChatGroupPart }): JSX.Element {
  if (part.kind === 'cards') {
    return <div className={styles.cards}><TurnThreadActions turnId={part.turnId} /></div>
  }
  return (
    <div
      className={styles.bubble}
      data-first={previous?.kind !== 'bubble' || undefined}
      data-last={next?.kind !== 'bubble' || undefined}
    >
      <AssistantMessageContent text={part.text} streaming={false} turnId={part.turnId} itemId={part.itemId} />
    </div>
  )
}

function useWorkingLabel(
  turn: ConversationTurn | undefined,
  working: boolean,
  waitingForAnswer: boolean,
  activeItemId: string | null,
  streamingReasoning: string
): TurnThinkingLabel | null {
  const t = useT()
  const locale = useLocale()
  if (!turn || !(working || waitingForAnswer)) return null
  if (waitingForAnswer) return { kind: 'waitingForAnswer' }
  const liveTool = turn.items.findLast((item) => isToolLikeItemType(item.type) && isToolItemLive(item, { turnRunning: true }))
  if (liveTool) return { kind: 'thinking', title: formatActiveToolLabel(liveTool, locale) }
  const active = turn.items.find((item) => item.id === activeItemId)
  if (active?.type === 'agentMessage') return { kind: 'thinking', title: t('conversation.chat.writingReply') }
  return turnThinkingLabel({ items: turn.items, working: true, activeItemId, streamingReasoning, waitingForAnswer: false })
}

function formatChatTime(at: string, locale: string): string {
  const date = new Date(at)
  const today = date.toDateString() === new Date().toDateString()
  return new Intl.DateTimeFormat(locale, today
    ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
    : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)
}
