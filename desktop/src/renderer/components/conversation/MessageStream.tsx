import { useAutomationRunReveal } from '../../hooks/useAutomationRunReveal'
import { useToolCallReveal } from '../../hooks/useToolCallReveal'
import { attachmentImageScope, collectConversationImages, ConversationImagesContext, ImageReadScopeContext, type GalleryImage } from './imagePreview/galleryImages'
import { collectConversationVisualizations, ConversationVisualizationsContext, type VisualizationEntry } from './visualizationGallery'
import { useHistoryGapLoading } from '../../hooks/useHistoryGapLoading'
import { memo, useCallback, useMemo, useRef } from 'react'
import { useConversationStore } from '../../stores/conversationStore'
import { useConnectionStore } from '../../stores/connectionStore'
import { runningTurnFiles } from '../../stores/turnDiffs'
import { useThreadStore } from '../../stores/threadStore'
import { useHasPendingThreadOffer } from '../../stores/threadTasksStore'
import { useOwnedThreadsStore } from '../../stores/ownedThreadsStore'
import { useOwnedChannelMessages } from '../../stores/ownedChannelStore'
import { ChatTranscript } from './ChatTranscript'
import { useThreadHistoryStore, type HistoryGap } from '../../stores/threadHistoryStore'
import { useUIStore } from '../../stores/uiStore'
import { ConversationFindSurface } from '../../find/ConversationFindSurface'
import { useTranscriptViewport } from '../../hooks/useTranscriptViewport'
import { useScrollToLatestOnSend, type ComposerSendScrollRequest } from '../../hooks/useComposerSendScroll'
import { UserMessageBlock } from './UserMessageBlock'
import { ContextHandoffNotice } from './ContextHandoffNotice'
import { AgentResponseBlock } from './AgentResponseBlock'
import { useAgentSender } from './useAgentSender'
import { placeResponses, sameTurns } from './responseRuns'
import { ScrollToBottomButton } from './ScrollToBottomButton'
import { PersistentWorkingTimer } from './PersistentWorkingTimer'
import { RunningTurnChangesPill } from './RunningTurnChangesPill'
import changesPillStyles from './RunningTurnChangesPill.module.css'
import { StreamRetryNotice } from './StreamRetryNotice'
import { FeedbackSurvey } from './FeedbackSurvey'
import { SystemStatusDivider } from './SystemStatusDivider'
import { ConversationColumn } from './ConversationColumn'
import {
  VirtualizedTurnList,
  type ScrollToTurnOptions,
  type VirtualizedTurnListHandle
} from './virtualization/VirtualizedTurnList'
import type { TurnVirtualEntry } from './virtualization/turnVirtualLayout'
import type { ConversationItem, ConversationTurn } from '../../types/conversation'
import { getTurnContextHandoff } from '../../types/contextHandoff'
import { getSpawnedFromThreadId } from '../../utils/subAgentThreads'
import { findSupersededRetryTurnIds } from '../../utils/failedTurnResume'
import { isVisibleQueuedInput, isVisibleUserMessage } from '../../utils/visibleUserMessage'
import { isEmptyCompletedTurn } from '../../utils/turnPresentation'
import { isChannelReplyToolCall } from '../../utils/chatTranscript'
import { estimateQueuedInputDockHeightPx } from './queuedInputDockLayout'
import { TurnNavigation } from './turnNavigation/TurnNavigation'
import { ConversationAsides } from './conversationAside/ConversationAside'
import { hasInlineEditContent, isInlineEditableUserMessage } from '../../utils/inlineMessageEdit'
import { useInlineMessageEdit, type InlineEditState } from './useInlineMessageEdit'
import type { TurnModelSettings } from '../../utils/turnModelSettings'

const SCROLL_BUTTON_BASE_BOTTOM_PX = 10
const SCROLL_BUTTON_DOCK_GAP_PX = 10
const CHANGES_PILL_CELL_PX = 32
const CHANGES_PILL_BOTTOM_GAP_PX = 4
export const MESSAGE_STREAM_BOTTOM_BASE_PX = 40
const NO_HISTORY_GAPS: HistoryGap[] = []

function getStoreConversationImages(): GalleryImage[] {
  const state = useConversationStore.getState()
  return collectConversationImages(state.turns, { localFiles: !state.remoteWorkspaceActive,
    scope: attachmentImageScope(useThreadStore.getState().activeThreadId ?? undefined, state.workspacePath) })
}

function getStoreConversationVisualizations(): VisualizationEntry[] {
  return collectConversationVisualizations(useConversationStore.getState().turns)
}

interface MessageStreamProps {
  sendScrollRequest?: ComposerSendScrollRequest | null
  viewportKey?: string
  captureTurnSettings?: () => Promise<TurnModelSettings>
  persistentWorking?: boolean
}

export function MessageStream({ sendScrollRequest = null, viewportKey, captureTurnSettings, persistentWorking = false }: MessageStreamProps): JSX.Element {
  const threadId = useThreadStore(s => s.activeThreadId)
  const workspacePath = useConversationStore(s => s.workspacePath)
  const connectionEpoch = useConnectionStore(s => s.connectionEpoch)
  const scope = useMemo(() => attachmentImageScope(threadId ?? undefined, workspacePath), [threadId, workspacePath, connectionEpoch])
  return (
    <ImageReadScopeContext.Provider value={scope}>
    <ConversationImagesContext.Provider value={getStoreConversationImages}>
      <ConversationVisualizationsContext.Provider value={getStoreConversationVisualizations}>
        <MessageStreamContent viewportKey={viewportKey} sendScrollRequest={sendScrollRequest} captureTurnSettings={captureTurnSettings} persistentWorking={persistentWorking} />
      </ConversationVisualizationsContext.Provider>
    </ConversationImagesContext.Provider>
    </ImageReadScopeContext.Provider>
  )
}

function MessageStreamContent({ sendScrollRequest = null, viewportKey, captureTurnSettings, persistentWorking = false }: MessageStreamProps): JSX.Element {
  const turns = useConversationStore((s) => s.turns)
  const turnStatus = useConversationStore((s) => s.turnStatus)
  const activeTurnId = useConversationStore((s) => s.activeTurnId)
  const streamingMessage = useConversationStore((s) => s.streamingMessage)
  const streamingMessageLastDeltaAt = useConversationStore((s) => s.streamingMessageLastDeltaAt)
  const streamingReasoning = useConversationStore((s) => s.streamingReasoning)
  const systemLabel = useConversationStore((s) => s.systemLabel)
  const streamRetry = useConversationStore((s) => s.streamRetry)
  const workspacePath = useConversationStore((s) => s.workspacePath)
  const showThinkingContent = useUIStore((s) => s.showThinkingContent)
  const activeThreadId = useThreadStore((s) => s.activeThreadId)
  const historyGaps = useThreadHistoryStore((s) => s.threadId === activeThreadId ? s.gaps : NO_HISTORY_GAPS)
  const historyHeadLoaded = useThreadHistoryStore((s) => s.threadId === activeThreadId && s.headLoaded)
  const gapIdBeforeTurn = useMemo(
    () => new Map(historyGaps.map((gap) => [gap.followingTurnId, gap.id])),
    [historyGaps]
  )
  const threadStartLoaded = historyHeadLoaded && turns.length > 0 && !gapIdBeforeTurn.has(turns[0].id)
  const ownedRecord = useOwnedThreadsStore((s) => s.records.find((record) => record.threadId === activeThreadId))
  const chat = ownedRecord?.presentation === 'chat'
  const channelMessages = useOwnedChannelMessages(chat ? activeThreadId : null)
  const hiddenTurnIds = useMemo(() => new Set(findSupersededRetryTurnIds(turns)), [turns])
  const turnDiffs = useConversationStore((s) => s.turnDiffs)
  const visibleTurns = useMemo(() => turns.filter((turn) => !hiddenTurnIds.has(turn.id)
    && (!isEmptyCompletedTurn(turn, (turnDiffs.get(turn.id)?.files.length ?? 0) > 0)
      || turn.items.some(isVisibleUserMessage))), [turns, turnDiffs, hiddenTurnIds])
  const visibleTurnIds = useMemo(() => new Set(visibleTurns.map((turn) => turn.id)), [visibleTurns])
  const responses = useMemo(() => placeResponses(
    turns.filter((turn) => !hiddenTurnIds.has(turn.id)),
    { shown: (turn) => visibleTurnIds.has(turn.id), separated: (turn) => gapIdBeforeTurn.has(turn.id) }
  ), [turns, hiddenTurnIds, visibleTurnIds, gapIdBeforeTurn])
  const threadList = useThreadStore((s) => s.threadList)
  const threadOrigin = useMemo(() => {
    const self = threadList.find((t) => t.id === activeThreadId)
    const parentId = self ? getSpawnedFromThreadId(self) : null
    if (!parentId) return null
    const parent = threadList.find((t) => t.id === parentId)
    return { refId: parentId, label: parent?.displayName?.trim() || undefined }
  }, [threadList, activeThreadId])
  const waitingOnThreadOffer = useHasPendingThreadOffer(
    turnStatus === 'running' && activeThreadId ? activeThreadId : '',
    activeTurnId ?? undefined
  )
  const queuedInputCount = useConversationStore((s) => s.queuedInputs.filter(isVisibleQueuedInput).length)
  const changesPillVisible = useConversationStore((s) => runningTurnFiles(s).length > 0)
  const { editing, startEdit, changeDraft, cancelEdit, submitEdit } = useInlineMessageEdit(captureTurnSettings)
  const columnRef = useRef<HTMLDivElement | null>(null)

  // Only the latest Turn changes during normal streaming, and ResizeObserver already
  // handles height-only changes, so do not walk the full history on every text delta.
  const latestTurn = turns[turns.length - 1]
  const latestTurnItemCount = latestTurn?.items.length ?? 0
  const latestChannelStreamingLength = chat && latestTurn
    ? latestTurn.items.reduce((sum, item) => sum + (isChannelReplyToolCall(item) ? (item.argumentsPreview?.length ?? 0) : 0), 0)
    : 0
  const contentLength = turns.length + latestTurnItemCount +
    (chat ? channelMessages.length + latestChannelStreamingLength : streamingMessage.length) +
    (showThinkingContent ? streamingReasoning.length : 0) +
    (streamRetry?.attempt ?? 0) +
    (turnStatus === 'running' && activeTurnId ? activeTurnId.length : 0) +
    (turnStatus === 'running' && !chat ? (streamingMessageLastDeltaAt ?? 0) : 0) +
    (systemLabel?.length ?? 0)

  const resolvedViewportKey = viewportKey ?? JSON.stringify([workspacePath, activeThreadId])
  const { scrollRef, showScrollButton, scrollToBottom, scrollController } = useTranscriptViewport(
    contentLength, resolvedViewportKey, turns.length > 0
  )
  const virtualListRef = useRef<VirtualizedTurnListHandle | null>(null)
  const scrollToTurn = useCallback(
    (turnId: string, options?: ScrollToTurnOptions) =>
      virtualListRef.current?.scrollToTurn(turnId, options) ?? Promise.resolve(null),
    []
  )
  const hasLoadedTurn = useCallback(
    (turnId: string) => visibleTurnIds.has(turnId),
    [visibleTurnIds]
  )
  const revealFindTurn = useCallback(
    (turnId: string) => scrollToTurn(turnId, { align: 'center', behavior: 'instant' }),
    [scrollToTurn]
  )
  useAutomationRunReveal(scrollRef, scrollToTurn)
  useToolCallReveal(scrollRef, scrollToTurn)
  useHistoryGapLoading(scrollRef, historyGaps, turns.length)
  useScrollToLatestOnSend(sendScrollRequest, scrollToBottom)
  const persistentWorkingStartedAt = useMemo(() => {
    if (chat || !persistentWorking || turnStatus !== 'running') return null
    const active = activeTurnId ? turns.find((turn) => turn.id === activeTurnId) : undefined
    if (active?.startedAt) return active.startedAt
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i].status === 'running' && turns[i].startedAt) return turns[i].startedAt
    }
    return turns[turns.length - 1]?.startedAt ?? null
  }, [activeTurnId, chat, persistentWorking, turnStatus, turns])
  // The dock floats over the bottom of the scroll region, so its height is reserved
  // below the last message and the scroll-to-bottom button is lifted by the same amount.
  const dockHeightPx = estimateQueuedInputDockHeightPx(queuedInputCount)
  const floatingPillVisible = changesPillVisible || persistentWorkingStartedAt !== null
  const floatingPillBottomPx = dockHeightPx + (dockHeightPx > 0 ? SCROLL_BUTTON_DOCK_GAP_PX : CHANGES_PILL_BOTTOM_GAP_PX)
  const scrollButtonBottomOffsetPx =
    SCROLL_BUTTON_BASE_BOTTOM_PX
    + (dockHeightPx > 0 ? dockHeightPx + SCROLL_BUTTON_DOCK_GAP_PX : 0)
    + (floatingPillVisible ? CHANGES_PILL_CELL_PX : 0)
  const bottomClearancePx = MESSAGE_STREAM_BOTTOM_BASE_PX + dockHeightPx

  interface RenderedTurnEntry extends TurnVirtualEntry {
    readonly turn: ConversationTurn
    readonly idx: number
    readonly isActiveTurn: boolean
    readonly gapId: number | undefined
    readonly leadingTurns: readonly ConversationTurn[]
    readonly absorbed: boolean
    readonly showTurn: boolean
  }

  const turnEntries = useMemo<RenderedTurnEntry[]>(() => {
    if (chat) return []
    const items: RenderedTurnEntry[] = []
    for (let idx = 0; idx < turns.length; idx++) {
      const turn = turns[idx]
      const isActiveTurn = turn.id === activeTurnId
      const gapId = gapIdBeforeTurn.get(turn.id)
      const response = responses.get(turn.id)
      const absorbed = response?.absorbed === true
      const openingMessage = turn.items.find(isVisibleUserMessage)
      const showTurn = visibleTurnIds.has(turn.id) &&
        (!absorbed || openingMessage != null || getTurnContextHandoff(turn) != null)
      if (!showTurn && gapId === undefined) continue
      const submissionId = openingMessage?.clientUserMessageId
      items.push({
        key: submissionId ? `submission-${submissionId}` : turn.id,
        turnId: turn.id,
        turn,
        idx,
        isActiveTurn,
        gapId,
        leadingTurns: response?.leading ?? NO_LEADING_TURNS,
        absorbed,
        showTurn,
        estimatedHeightPx: !showTurn ? 144 : (gapId !== undefined ? 424 : undefined)
      })
    }
    return items
  }, [activeTurnId, chat, gapIdBeforeTurn, responses, turns, visibleTurnIds])

  const lastVisibleTurn = visibleTurns.at(-1)
  const firstVisibleTurn = visibleTurns[0]

  const renderTurnEntry = useCallback((entry: RenderedTurnEntry) => {
    const { turn, idx, isActiveTurn, gapId, leadingTurns, absorbed, showTurn } = entry
    return (
      <>
        {gapId !== undefined && (
          <div className="dc-conversation-history-gap" data-history-gap={gapId} aria-hidden="true" />
        )}
        {showTurn && (
          <div
            data-turn-id={turn.id}
            className="dc-conversation-turn-shell"
            data-active={isActiveTurn ? 'true' : undefined}
          >
            <TurnBlock
              turn={turn}
              leadingTurns={leadingTurns}
              absorbed={absorbed}
              streamingMessage={isActiveTurn ? streamingMessage : ''}
              streamingReasoning={isActiveTurn ? streamingReasoning : ''}
              isRunning={
                (turnStatus === 'running' || turnStatus === 'waitingInput' || turnStatus === 'waitingApproval') &&
                isActiveTurn
              }
              showWorkingLine={
                turnStatus === 'running' &&
                isActiveTurn &&
                !systemLabel &&
                !waitingOnThreadOffer
              }
              isActiveTurn={isActiveTurn}
              isLastTurn={idx === turns.length - 1}
              isLastVisibleTurn={turn === lastVisibleTurn}
              systemLabel={turn === lastVisibleTurn ? systemLabel : null}
              isFirstTurn={turn === firstVisibleTurn && threadStartLoaded}
              threadOrigin={threadOrigin}
              isIdle={turnStatus === 'idle'}
              editing={editing}
              onStartEdit={(item) => startEdit(turn, item)}
              onDraftChange={changeDraft}
              onCancelEdit={cancelEdit}
              onSubmitEdit={() => { void submitEdit() }}
            />
          </div>
        )}
      </>
    )
  }, [
    cancelEdit,
    changeDraft,
    editing,
    firstVisibleTurn,
    lastVisibleTurn,
    startEdit,
    streamingMessage,
    streamingReasoning,
    submitEdit,
    systemLabel,
    threadOrigin,
    threadStartLoaded,
    turnStatus,
    turns.length,
    waitingOnThreadOffer
  ])

  return (
    <div style={{ position: 'relative', flex: 1, overflow: 'hidden' }}>
      <div
        ref={scrollRef}
        className="dc-conversation-message-stream"
        data-testid="message-stream"
        aria-live="polite"
        aria-atomic="false"
        aria-label="Conversation messages"
        role="log"
        style={{ paddingBottom: 0 }}
      >
        <ConversationFindSurface
          threadId={activeThreadId}
          getContainer={() => scrollRef.current}
          contentKey={contentLength}
          turns={chat ? undefined : turns}
          activeTurnId={activeTurnId}
          streamingMessage={streamingMessage}
          revealTurn={chat ? undefined : revealFindTurn}
        />
        <ConversationColumn ref={columnRef} className="dc-conversation-column-stack">
          {chat ? (
            <ChatTranscript
              turns={turns}
              channelMessages={channelMessages}
              hiddenTurnIds={hiddenTurnIds}
              gapIdBeforeTurn={gapIdBeforeTurn}
              historyComplete={historyHeadLoaded && historyGaps.length === 0}
              activeTurnId={activeTurnId}
              working={turnStatus === 'running' && !systemLabel}
              waitingForAnswer={turnStatus === 'waitingInput' || turnStatus === 'waitingApproval'}
              streamingReasoning={streamingReasoning}
            />
          ) : (
            <VirtualizedTurnList
              cacheKey={resolvedViewportKey}
              entries={turnEntries}
              scrollController={scrollController}
              renderEntry={renderTurnEntry}
              handleRef={virtualListRef}
            />
          )}

          {!chat && editing && !turns.some((turn) =>
            turn.id === editing.turnId && turn.items.some((item) => item.id === editing.itemId)
          ) && (
            <UserMessageBlock
              text={editing.draftText}
              nativeInputParts={editing.inputParts}
              editing
              editText={editing.draftText}
              editSubmitting={editing.submitting}
              editSubmitDisabled={
                turnStatus !== 'idle' || editing.submitting || !hasInlineEditContent(editing.draftText, editing.inputParts)
              }
              onEditTextChange={changeDraft}
              onCancelEdit={cancelEdit}
              onSubmitEdit={() => { void submitEdit() }}
            />
          )}

          {systemLabel && visibleTurns.length === 0 && <SystemStatusDivider labelKey={systemLabel} />}

          {streamRetry && <StreamRetryNotice status={streamRetry} />}

          {activeThreadId && <FeedbackSurvey key={activeThreadId} threadId={activeThreadId} />}

          <div
            className="dc-conversation-bottom-clearance"
            style={{ height: bottomClearancePx }}
            aria-hidden="true"
          />
        </ConversationColumn>
      </div>

      {!chat && (
        <TurnNavigation
          scrollRef={scrollRef}
          columnRef={columnRef}
          scrollToTurn={scrollToTurn}
          hasLoadedTurn={hasLoadedTurn}
        />
      )}

      <ConversationAsides scrollRef={scrollRef} />

      <div className="dc-conversation-column-controls">
        <div className={changesPillStyles.slot} style={{ bottom: floatingPillBottomPx }}>
          {persistentWorkingStartedAt !== null && <PersistentWorkingTimer startedAt={persistentWorkingStartedAt} />}
          <RunningTurnChangesPill />
        </div>

        {showScrollButton && (
          <ScrollToBottomButton
            onClick={scrollToBottom}
            bottomOffsetPx={scrollButtonBottomOffsetPx}
            working={turnStatus === 'running' && !waitingOnThreadOffer}
          />
        )}
      </div>
    </div>
  )
}

const NO_LEADING_TURNS: readonly ConversationTurn[] = []

interface TurnBlockProps {
  turn: ConversationTurn
  leadingTurns: readonly ConversationTurn[]
  absorbed: boolean
  streamingMessage: string
  streamingReasoning: string
  isRunning: boolean
  showWorkingLine: boolean
  isActiveTurn: boolean
  isLastTurn: boolean
  isLastVisibleTurn: boolean
  systemLabel: string | null
  isFirstTurn: boolean
  threadOrigin: { refId: string; label?: string } | null
  isIdle: boolean
  editing: InlineEditState | null
  onStartEdit: (item: ConversationItem) => void
  onDraftChange: (draftText: string) => void
  onCancelEdit: () => void
  onSubmitEdit: () => void
}

const TurnBlock = memo(function TurnBlock({
  turn,
  leadingTurns,
  absorbed,
  streamingMessage,
  streamingReasoning,
  isRunning,
  showWorkingLine,
  isActiveTurn,
  isLastTurn,
  isLastVisibleTurn,
  systemLabel,
  isFirstTurn,
  threadOrigin,
  isIdle,
  editing,
  onStartEdit,
  onDraftChange,
  onCancelEdit,
  onSubmitEdit
}: TurnBlockProps): JSX.Element {
  const userItems = turn.items.filter(
    (i: ConversationItem) => isVisibleUserMessage(i)
  )
  const canEditUserMessage = isLastTurn && !isActiveTurn && userItems.length > 0
  const handoff = getTurnContextHandoff(turn)
  const sender = useAgentSender(turn)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--conversation-block-gap)' }}>
      {handoff && <ContextHandoffNotice handoff={handoff} />}
      {userItems.map((item: ConversationItem, idx) => {
        const origin = idx === 0 && !item.triggerKind ? sender ?? (isFirstTurn ? threadOrigin : null) : null
        const showOrigin = origin != null
        return (
        <UserMessageBlock
          key={item.clientUserMessageId ?? item.id}
          messageId={item.id}
          entranceId={item.clientUserMessageId ?? item.id}
          text={item.text ?? ''}
          nativeInputParts={item.nativeInputParts}
          imageDataUrls={item.imageDataUrls}
          images={item.images}
          createdAt={item.createdAt}
          triggerKind={showOrigin ? 'thread' : item.triggerKind}
          triggerLabel={showOrigin ? origin.label : item.triggerLabel}
          triggerRefId={showOrigin ? origin.refId : item.triggerRefId}
          sentAsGoal={item.sentAsGoal === true}
          editable={canEditUserMessage && idx === userItems.length - 1 && isIdle && isInlineEditableUserMessage(item)}
          onEdit={() => onStartEdit(item)}
          editing={editing?.turnId === turn.id && editing.itemId === item.id}
          editText={editing?.turnId === turn.id && editing.itemId === item.id ? editing.draftText : undefined}
          editSubmitting={editing?.turnId === turn.id && editing.itemId === item.id ? editing.submitting : false}
          editSubmitDisabled={
            !isIdle ||
            (editing?.turnId === turn.id && editing.itemId === item.id
              ? editing.submitting || !hasInlineEditContent(editing.draftText, editing.inputParts)
              : false)
          }
          onEditTextChange={onDraftChange}
          onCancelEdit={onCancelEdit}
          onSubmitEdit={onSubmitEdit}
        />
        )
      })}

      {!absorbed && <AgentResponseBlock
        turn={turn}
        leadingTurns={leadingTurns}
        streamingMessage={streamingMessage}
        streamingReasoning={streamingReasoning}
        isRunning={isRunning}
        showWorkingLine={showWorkingLine}
        isLastTurn={isLastTurn}
        isLastVisibleTurn={isLastVisibleTurn}
        systemLabel={systemLabel}
      />}
    </div>
  )
}, areTurnBlockPropsEqual)

function areTurnBlockPropsEqual(previous: TurnBlockProps, next: TurnBlockProps): boolean {
  return previous.turn === next.turn &&
    sameTurns(previous.leadingTurns, next.leadingTurns) &&
    previous.absorbed === next.absorbed &&
    previous.streamingMessage === next.streamingMessage &&
    previous.streamingReasoning === next.streamingReasoning &&
    previous.isRunning === next.isRunning &&
    previous.showWorkingLine === next.showWorkingLine &&
    previous.isActiveTurn === next.isActiveTurn &&
    previous.isLastTurn === next.isLastTurn &&
    previous.isLastVisibleTurn === next.isLastVisibleTurn &&
    previous.systemLabel === next.systemLabel &&
    previous.isFirstTurn === next.isFirstTurn &&
    previous.threadOrigin === next.threadOrigin &&
    previous.isIdle === next.isIdle &&
    previous.editing === next.editing
}
