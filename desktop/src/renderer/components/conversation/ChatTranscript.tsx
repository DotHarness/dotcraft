import { useMemo, useState } from 'react'
import { Copy, GitBranch, MoreHorizontal } from 'lucide-react'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { useConversationStore } from '../../stores/conversationStore'
import { addToast } from '../../stores/toastStore'
import { isToolLikeItemType, type ConversationTurn } from '../../types/conversation'
import { buildChatEntries, type ChatGroupPart } from '../../utils/chatTranscript'
import { isToolItemLive } from '../../utils/toolCallAggregation'
import { formatActiveToolLabel } from '../../utils/toolGroupLabel'
import { DesktopPluginMessageActions } from '../desktopPlugins/DesktopPluginActions'
import { ContextMenu, type ContextMenuEntry, type ContextMenuPosition } from '../ui/ContextMenu'
import { IconButton } from '../ui/IconButton'
import { assistantMessageCopyText } from './assistantMessageSegments'
import { AssistantMessageContent } from './AssistantMessageContent'
import { MessageCopyButton } from './MessageCopyButton'
import { MessageHoverTray } from './MessageHoverTray'
import { TurnFailureNotice } from './TurnFailureNotice'
import { TurnThreadActions } from './TurnThreadActions'
import { TurnWorkingLine } from './TurnWorkingLine'
import { turnThinkingLabel, type TurnThinkingLabel } from './turnThinkingStatus'
import { useMessageFork } from './useMessageFork'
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
  const entries = useMemo(
    () => buildChatEntries(turns, hiddenTurnIds, gapIdBeforeTurn, Date.now()),
    [turns, hiddenTurnIds, gapIdBeforeTurn]
  )
  const activeTurn = activeTurnId ? turns.find((turn) => turn.id === activeTurnId) : undefined
  const lastTurnId = turns.at(-1)?.id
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
                presentation="chat"
              />
            )
          case 'failure':
            return <TurnFailureNotice key={entry.key} message={entry.turn.error ?? ''} providerError={entry.turn.providerError} />
          case 'group':
            return (
              <div key={entry.key} className={styles.group}>
                {entry.parts.map((part, index) => part.kind === 'cards' ? (
                  <div key={part.key} className={styles.cards}><TurnThreadActions turnId={part.turnId} /></div>
                ) : (
                  <ChatMessage
                    key={part.key}
                    part={part}
                    joinsPrevious={entry.parts[index - 1]?.kind === 'message'}
                    joinsNext={entry.parts[index + 1]?.kind === 'message'}
                    isLastTurn={part.turnId === lastTurnId}
                  />
                ))}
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

function ChatMessage({ part, joinsPrevious, joinsNext, isLastTurn }: {
  part: Extract<ChatGroupPart, { kind: 'message' }>
  joinsPrevious: boolean
  joinsNext: boolean
  isLastTurn: boolean
}): JSX.Element {
  const t = useT()
  const threadId = useConversationStore((s) => s.turns.find((turn) => turn.id === part.turnId)?.threadId)
  const [hovered, setHovered] = useState(false)
  const [focusedWithin, setFocusedWithin] = useState(false)
  const [menu, setMenu] = useState<ContextMenuPosition | null>(null)
  const fork = useMessageFork({ threadId, turnId: part.turnId, itemId: part.item.id, isLastTurn })
  const copyText = assistantMessageCopyText(part.item.text ?? '')
  const visible = hovered || focusedWithin || menu !== null
  const menuItems: ContextMenuEntry[] = [
    {
      label: t('conversation.copyMessage'),
      icon: <Copy size={14} aria-hidden />,
      onClick: () => {
        setMenu(null)
        void navigator.clipboard.writeText(copyText)
      }
    },
    ...(fork.available ? [{
      label: t('conversation.forkMessage'),
      icon: <GitBranch size={14} aria-hidden />,
      onClick: () => {
        setMenu(null)
        fork.fork()
      }
    }] : [])
  ]

  function handleContextMenu(event: React.MouseEvent<HTMLDivElement>): void {
    if (event.defaultPrevented || (event.target instanceof Element && event.target.closest('a, input, textarea, [role="menu"]'))) return
    event.preventDefault()
    const selectionText = window.getSelection()?.toString() ?? ''
    if (selectionText) {
      void window.api.shell.showReplyTextMenu({ x: event.clientX, y: event.clientY, selectionText })
        .catch(() => addToast(t('conversation.selection.menuFailed'), 'error'))
      return
    }
    setMenu({ x: event.clientX, y: event.clientY })
  }

  return (
    <div
      className={styles.message}
      style={{ userSelect: 'text' }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocusedWithin(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocusedWithin(false)
      }}
      onContextMenu={handleContextMenu}
    >
      {part.paragraphs.map((paragraph, index) => (
        <div
          key={index}
          className={styles.bubble}
          data-first={(index === 0 && !joinsPrevious) || undefined}
          data-last={(index === part.paragraphs.length - 1 && !joinsNext) || undefined}
        >
          <AssistantMessageContent text={paragraph} streaming={false} threadId={threadId} turnId={part.turnId} itemId={part.item.id} />
        </div>
      ))}
      <MessageHoverTray side="end" visible={visible}>
        <MessageCopyButton getText={() => copyText} visible={visible} wrapperStyle={{ position: 'static', display: 'inline-flex' }} />
        {threadId && (
          <DesktopPluginMessageActions
            visible={visible}
            message={{ id: part.item.id, threadId, turnId: part.turnId, text: copyText, createdAt: part.item.createdAt }}
          />
        )}
        <IconButton
          size={24}
          radius={6}
          icon={<MoreHorizontal size={14} aria-hidden />}
          label={t('conversation.moreMessageActions')}
          tooltipLabel={t('conversation.moreMessageActions')}
          tooltipPlacement="top"
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect()
            setMenu({ x: rect.left, y: rect.bottom + 4 })
          }}
        />
      </MessageHoverTray>
      {menu && <ContextMenu position={menu} onClose={() => setMenu(null)} items={menuItems} />}
      {fork.dialog}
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
