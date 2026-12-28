import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { Copy, Reply } from 'lucide-react'
import type { OwnedChannelMessage } from '../../../shared/ownedThreads'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { useConversationStore } from '../../stores/conversationStore'
import { addToast } from '../../stores/toastStore'
import type { ConversationTurn } from '../../types/conversation'
import { buildChatEntries, onlyStartedChatTurn, type ChatGroupPart } from '../../utils/chatTranscript'
import { useConductorRelayStore } from '../conductor/relayRequests'
import { SpaceChangeNotice } from '../conductor/SpaceChangeNotice'
import { ReportReplyImages } from '../conductor/ReportReplyImages'
import { RelayCards, RelayReceiptCard, useRelayChats } from '../conductor/RelayCards'
import { SuggestedChatsCard } from '../conductor/SuggestedChatsCard'
import { RememberMessageButton } from '../memory/RememberMessageButton'
import { DesktopPluginMessageActions } from '../desktopPlugins/DesktopPluginActions'
import { ContextMenu, type ContextMenuEntry, type ContextMenuPosition } from '../ui/ContextMenu'
import { IconButton } from '../ui/IconButton'
import { assistantMessageCopyText } from './assistantMessageSegments'
import { AssistantMessageContent } from './AssistantMessageContent'
import { ChatHandoffLines } from './ChatHandoffLines'
import { ChatOriginLine } from './ChatOriginLine'
import { MessageCopyButton } from './MessageCopyButton'
import { MessageHoverTray } from './MessageHoverTray'
import { quoteMessageInComposer } from './quoteMessage'
import { TurnFailureNotice } from './TurnFailureNotice'
import { TurnNextStep } from './TurnNextStep'
import { TurnWorkingLine } from './TurnWorkingLine'
import { turnThinkingLabel } from './turnThinkingStatus'
import { UserMessageBlock } from './UserMessageBlock'
import styles from './ChatTranscript.module.css'

interface ChatTranscriptProps {
  readOnly?: boolean
  turns: readonly ConversationTurn[]
  channelMessages: readonly OwnedChannelMessage[]
  hiddenTurnIds: ReadonlySet<string>
  gapIdBeforeTurn: ReadonlyMap<string, number>
  historyComplete: boolean
  activeTurnId: string | null
  working: boolean
  waitingForAnswer: boolean
  streamingReasoning: string
}

export function ChatTranscript({
  readOnly = false,
  turns,
  channelMessages,
  hiddenTurnIds,
  gapIdBeforeTurn,
  historyComplete,
  activeTurnId,
  working,
  waitingForAnswer,
  streamingReasoning
}: ChatTranscriptProps): JSX.Element {
  const locale = useLocale()
  const t = useT()
  const activeItemId = useConversationStore((s) => s.activeItemId)
  const entries = useMemo(
    () => buildChatEntries(turns, hiddenTurnIds, gapIdBeforeTurn, Date.now(), channelMessages),
    [turns, hiddenTurnIds, gapIdBeforeTurn, channelMessages]
  )
  const firstChatTurn = useMemo(() => historyComplete ? onlyStartedChatTurn(turns) : null, [historyComplete, turns])
  const firstChatTipTurnId = firstChatTurn && firstChatTurn.id !== activeTurnId ? firstChatTurn.id : null
  const activeTurn = activeTurnId ? turns.find((turn) => turn.id === activeTurnId) : undefined
  const threadId = turns.at(-1)?.threadId
  const allReceipts = useConductorRelayStore((s) => s.receipts)
  const receipts = useMemo(() => allReceipts.filter((receipt) => receipt.conductorThreadId === threadId), [allReceipts, threadId])
  const relayed = useRelayChats(threadId ?? '')
  // A waiting chat's card sits under the latest reply its wait report woke, or at the end until there is one.
  const relayAnchors = useMemo(() => {
    const anchors = new Map<string, string>()
    for (const entry of entries) {
      if (entry.kind === 'group' && entry.origin?.kind === 'chat' && entry.origin.waiting) anchors.set(entry.origin.threadId, entry.key)
    }
    return anchors
  }, [entries])
  const entryKeys = new Set(entries.map((entry) => entry.key))
  const relayAt = (key: string | null): ReactNode => {
    const shown = receipts
      .filter((receipt) => key === null ? receipt.afterKey === null || !entryKeys.has(receipt.afterKey) : receipt.afterKey === key)
      .map((receipt) => <RelayReceiptCard key={receipt.id} receipt={receipt} />)
    const requests = relayed.filter((request) => (relayAnchors.get(request.chat.threadId) ?? null) === key)
    return (
      <>
        {shown}
        {!readOnly && threadId && requests.length > 0 ? <RelayCards threadId={threadId} requests={requests} afterKey={key ?? entries.at(-1)?.key ?? null} /> : null}
      </>
    )
  }
  const showWorkingLine = working || waitingForAnswer
  const label = activeTurn ? turnThinkingLabel({
    items: activeTurn.items, working: showWorkingLine, waitingForAnswer, activeItemId, streamingReasoning
  }) : null

  const renderEntry = (entry: (typeof entries)[number]): ReactNode => {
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
            entranceId={entry.item.clientUserMessageId ?? entry.item.id}
            text={entry.item.text ?? ''}
            nativeInputParts={entry.item.nativeInputParts}
            imageDataUrls={entry.item.imageDataUrls}
            images={entry.item.images}
            createdAt={entry.item.createdAt}
            sentAsGoal={entry.item.sentAsGoal === true}
            presentation="chat"
          />
        )
      case 'spaceChange':
        return <SpaceChangeNotice key={entry.key} changes={entry.changes} threadId={threadId} />
      case 'failure':
        return <TurnFailureNotice key={entry.key} message={entry.turn.error ?? ''} providerError={entry.turn.providerError} />
      case 'group':
        return (
          <div key={entry.key} className={styles.group}>
            {entry.origin ? <ChatOriginLine origin={entry.origin} threadId={threadId} /> : null}
            {entry.parts.map((part) => part.kind === 'cards' ? (
              <div key={part.key} className={styles.cards}>
                <ChatHandoffLines turnId={part.turnId} parentThreadId={threadId} />
                {part.turnId === firstChatTipTurnId ? <p className={styles.tip}>{t('conductor.firstChatTip')}</p> : null}
              </div>
            ) : part.kind === 'suggestions' ? (
              !readOnly && threadId ? <SuggestedChatsCard key={part.key} threadId={threadId} callIds={part.callIds} /> : null
            ) : part.kind === 'nextStep' ? (
              !readOnly && <TurnNextStep key={part.key} turnId={part.turnId} />
            ) : (
              <ChatMessage key={part.key} part={part} readOnly={readOnly} />
            ))}
            {relayAt(entry.key)}
          </div>
        )
    }
  }

  return (
    <div className={styles.chat} data-testid="chat-transcript">
      {entries.map((entry) => <Fragment key={entry.key}>{renderEntry(entry)}{entry.kind === 'group' ? null : relayAt(entry.key)}</Fragment>)}
      {relayAt(null)}
      {activeTurn ? (
        <TurnWorkingLine
          turnId={activeTurn.id}
          working={showWorkingLine}
          label={label}
          keepSpace
          afterTool={false}
          tasksThreadId={activeTurn.threadId}
        />
      ) : null}
    </div>
  )
}

function ChatMessage({ part, readOnly }: {
  readOnly: boolean
  part: Extract<ChatGroupPart, { kind: 'message' }>
}): JSX.Element {
  const t = useT()
  const { id: turnId, threadId } = part.turn
  const [hovered, setHovered] = useState(false)
  const [focusedWithin, setFocusedWithin] = useState(false)
  const [menu, setMenu] = useState<ContextMenuPosition | null>(null)
  const copyText = assistantMessageCopyText(part.message.text)
  const streaming = part.message.streaming === true
  const visible = !streaming && (hovered || focusedWithin || menu !== null)
  const message = { id: part.message.id, threadId, turnId, text: copyText, createdAt: part.message.createdAt }
  const reply = (): void => {
    setMenu(null)
    quoteMessageInComposer(message)
  }
  const menuItems: ContextMenuEntry[] = [
    {
      label: t('conversation.replyToMessage'),
      icon: <Reply size={14} aria-hidden />,
      disabled: readOnly,
      onClick: reply
    },
    {
      label: t('conversation.copyMessage'),
      icon: <Copy size={14} aria-hidden />,
      onClick: () => {
        setMenu(null)
        void navigator.clipboard.writeText(copyText)
      }
    }
  ]

  function handleContextMenu(event: React.MouseEvent<HTMLDivElement>): void {
    if (event.defaultPrevented || (event.target instanceof Element && event.target.closest('a, input, textarea, [role="menu"]'))) return
    event.preventDefault()
    const selectionText = window.getSelection()?.toString() ?? ''
    if (selectionText) {
      void window.api.shell.showTextMenu({ x: event.clientX, y: event.clientY, selectionText })
        .catch(() => addToast(t('conversation.selection.menuFailed'), 'error'))
      return
    }
    setMenu({ x: event.clientX, y: event.clientY })
  }

  const content = (
    <AssistantMessageContent text={part.message.text} streaming={streaming} threadId={threadId} turnId={turnId} itemId={part.message.id} readOnly={readOnly} />
  )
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
      <div className={styles.reply}>
        {part.message.text.includes('![')
          ? <ReportReplyImages turn={part.turn}>{content}</ReportReplyImages>
          : content}
      </div>
      <MessageHoverTray visible={visible}>
        <IconButton
          size={20}
          radius={6}
          icon={<Reply size={13} aria-hidden />}
          label={t('conversation.replyToMessage')}
          tooltipLabel={t('conversation.replyToMessage')}
          tooltipPlacement="top"
          disabled={readOnly}
          onClick={reply}
        />
        <MessageCopyButton getText={() => copyText} visible={visible} size={20} wrapperStyle={{ position: 'static', display: 'inline-flex' }} />
        <RememberMessageButton visible={visible} message={message} size={20} />
        <DesktopPluginMessageActions visible={visible} message={message} size={20} />
      </MessageHoverTray>
      {menu && <ContextMenu position={menu} onClose={() => setMenu(null)} items={menuItems} />}
    </div>
  )
}

function formatChatTime(at: string, locale: string): string {
  const date = new Date(at)
  const today = date.toDateString() === new Date().toDateString()
  return new Intl.DateTimeFormat(locale, today
    ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
    : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)
}
