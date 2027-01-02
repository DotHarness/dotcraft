import { memo, useContext, useEffect, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode } from 'react'
import { AsyncQuestionAnswerButton } from './AsyncQuestionDock'
import type { ConversationItem, ConversationTurn } from '../../types/conversation'
import { isToolLikeItemType } from '../../types/conversation'
import { ThinkingIndicator } from './ThinkingIndicator'
import { TurnWorkingLine } from './TurnWorkingLine'
import { TurnStatusSeat } from './TurnStatusSeat'
import { turnThinkingLabel } from './turnThinkingStatus'
import { ToolCallCard, type ShellRuntimeScope } from './ToolCallCard'
import { AgentMessage } from './AgentMessage'
import { TurnActivitySummary, type TurnActivityDisclosureState } from './TurnActivitySummary'
import { getProvisionalReplyIndex, getTaskWake, getTurnActivityState } from './turnActivityModel'
import { resolveCoreFallbackPlan, splitActivityTimelineSlices, type ActivityTimelineEntry } from './turnActivityTimeline'
import { ActivityWindowing, ActivityWindows } from './virtualization/ActivityWindows'
import { ConversationNodeFlow, renderFoldableTimeline, type ConversationRenderNode } from './virtualization/ConversationNodeFlow'
import {
  buildResponseWorkEntries,
  collectPinnedIntermediateEntryIndices,
  isStreamToolRunItem,
  turnOmitsWork,
  type ResponseStreamEntry,
  type TurnStreamSlice
} from './responseWorkStream'
import { ResponseCompletionContent } from './ResponseCompletionContent'
import { ServerPreviewCard } from './ServerPreviewCard'
import { TurnBrowserExtensionSuggestion } from './BrowserExtensionSuggestion'
import { TurnFeedbackSurvey } from './FeedbackSurvey'
import { TurnNextStep } from './TurnNextStep'
import { startedServer } from '../../utils/startedServer'
import { isThreadActionToolItem, isWrapUpItem, parseThreadToolAction, threadTaskCardKind } from '../../utils/threadToolDisplay'
import { selectVisibleTurnThreadTasks, TurnThreadTaskCards } from './threadTasks/TurnThreadTaskCards'
import { ApprovalCard } from './ApprovalCard'
import { SystemNoticeBlock } from './SystemNoticeBlock'
import { SystemStatusDivider } from './SystemStatusDivider'
import { UserMessageBlock } from './UserMessageBlock'
import { ImageGenerationEntry } from './ImageGenerationEntry'
import { WebSearchItemRow } from './WebSearchItemRow'
import { useWebCitationSources } from './useWebCitationSources'
import { ImageReadScopeContext, toolOutputImages } from './imagePreview/galleryImages'
import { ViewedImagesRow } from './ViewedImagesRow'
import { planToolRunRender } from '../../utils/toolCallAggregation'
import type { AggregatedToolCall } from '../../utils/toolCallAggregation'
import { isToolItemLive } from '../../utils/toolCallAggregation'
import { getToolRowIcon, isToolExecutionFailure } from '../../utils/toolCallDisplay'
import { isCodeModeExecItem } from '../../utils/codeModeExec'
import { useConversationStore } from '../../stores/conversationStore'
import { useUIStore } from '../../stores/uiStore'
import { useSideChatStore } from '../../stores/sideChatStore'
import { useThreadStore } from '../../stores/threadStore'
import { hasPendingThreadOffer, useThreadTasks } from '../../stores/threadTasksStore'
import { findSideChat } from '../../utils/sideChat'
import { isSideChatMainMessage } from './SideChatMainMessageRow'
import { useDesktopPluginRegistry } from '../../plugins/desktopPluginRegistry'
import { ToolDisclosure } from './ToolDisclosure'
import { ToolIconHandoff } from './ToolIconHandoff'
import { ToolRowPluginIcon, useToolRowImageIconKey } from './ToolRowPluginIcon'
import { ToolLabelHandoff } from './ToolLabelHandoff'
import { useToolCallRevealTarget } from '../../stores/toolCallRevealStore'
import { useTranscriptTurnHasFileChanges, useTranscriptWriteItemDiffs } from './transcriptDiffs'
import { isMidTurnTaskNotice } from '../../utils/visibleUserMessage'
import { isEmptyCompletedTurn } from '../../utils/turnPresentation'
import { getSubAgentChipDisplay, SubAgentEndingChips } from './SubAgentChips'
import { isMidTurnSubAgentEnding } from '../../utils/subAgentEndings'
import { SubAgentGroupChips } from './SubAgentGroupChips'
import { useLocale } from '../../contexts/LocaleContext'
import { formatActiveToolLabel, formatToolGroupLabel, getToolGroupIconItem } from '../../utils/toolGroupLabel'
import { RunningShimmer } from '../ui/RunningShimmer'
import { CORE_TOOL_PRESENTATION_IDS } from '../../utils/toolRendererRegistry'
import { resolveToolKind } from '../../utils/toolKind'
import { CapacityRetryRow } from './CapacityRetryRow'
import { TurnFailureNotice } from './TurnFailureNotice'
import { TurnWorkLoader, type TurnItemsExpansionLoader } from './TurnWorkLoader'
import { TaskWakeLine } from './ResponseLeadingTurn'
import { responseStartedAt } from './responseRuns'
import type { ToolRowIcon } from './ToolRowGlyph'

interface AgentResponseBlockProps {
  turn: ConversationTurn
  streamingMessage?: string
  streamingReasoning?: string
  isRunning?: boolean
  isLastTurn?: boolean
  isLastVisibleTurn?: boolean
  showWorkingLine?: boolean
  systemLabel?: string | null
  activeItemIdOverride?: string | null
  shellRuntimeScope?: ShellRuntimeScope
  readOnly?: boolean
  showsTurnStatus?: boolean
  transcriptNextStep?: ReactNode
  feedbackSurvey?: ReactNode
  renderTurnCompletion?: (turnIds: readonly string[]) => ReactNode
  loadTurnItems?: TurnItemsExpansionLoader
  leadingTurns?: readonly ConversationTurn[]
}

const NO_TURNS: readonly ConversationTurn[] = []
const OPEN_DISCLOSURE_STATE: TurnActivityDisclosureState = { open: true, expanded: true, mounted: true }

function normalizedErrorMessage(message: string | undefined): string {
  return (message ?? '').trim()
}

const LABEL_HOLD_MS = 1000
const SETTLE_GRACE_MS = 400

const iconComponentIds = new WeakMap<object, number>()
let nextIconComponentId = 1

function getIconComponentId(component: object): number {
  let id = iconComponentIds.get(component)
  if (id === undefined) {
    id = nextIconComponentId++
    iconComponentIds.set(component, id)
  }
  return id
}

/** Streaming messages and reasoning arrive as placeholder items, so live text keeps its place among committed items. */
export const AgentResponseBlock = memo(function AgentResponseBlock({
  turn,
  streamingMessage = '',
  streamingReasoning = '',
  isRunning = false,
  isLastTurn = false,
  isLastVisibleTurn = false,
  showWorkingLine = false,
  systemLabel = null,
  activeItemIdOverride,
  shellRuntimeScope = 'conversation',
  readOnly = false,
  showsTurnStatus = !readOnly,
  transcriptNextStep,
  feedbackSurvey,
  renderTurnCompletion,
  loadTurnItems,
  leadingTurns = NO_TURNS
}: AgentResponseBlockProps): JSX.Element | null {
  useDesktopPluginRegistry((state) => state.toolRenderers)
  const pendingUserInput = useConversationStore((s) => isRunning ? s.pendingUserInput : null)
  const activeItemIdFromStore = useConversationStore((s) =>
    isRunning && activeItemIdOverride === undefined ? s.activeItemId : null
  )
  const showThinkingContent = useUIStore((s) => s.showThinkingContent)
  const hasFileChanges = useTranscriptTurnHasFileChanges(turn.id)
  const awaitingTasks = useThreadStore((state) =>
    isLastVisibleTurn && state.runtimeSnapshots.get(turn.threadId)?.hasBackgroundWork === true)
  const completedGoalEntry = useThreadStore((state) => state.completedGoalSnapshots.get(turn.threadId))
  const completedGoalForTurn = completedGoalEntry && !isRunning
    && (completedGoalEntry.turnId ? completedGoalEntry.turnId === turn.id : isLastVisibleTurn)
    ? completedGoalEntry.goal
    : null
  const activeItemId =
    activeItemIdOverride !== undefined ? activeItemIdOverride : activeItemIdFromStore
  const citationSources = useWebCitationSources(turn, streamingMessage, leadingTurns)

  const inSideChat = useSideChatStore((state) => findSideChat(state.chats, turn.threadId) != null)
  const getTurnRenderableItems = (member: ConversationTurn, memberRunning: boolean): ConversationItem[] =>
    hydrateToolCallItems(member.items)
      .filter((item) => item.systemNotice?.kind !== 'contextHandoff' && !shouldHideCoordinationTool(item, memberRunning))
      .filter((item) => isDefaultRenderableItem(item) || (inSideChat && isSideChatMainMessageItem(item)))

  const imageReadScope = useContext(ImageReadScopeContext) ?? undefined
  const leadingRenderable = leadingTurns.map((member) => ({
    turn: member,
    items: getTurnRenderableItems(member, false)
  }))
  const renderableItems = getTurnRenderableItems(turn, isRunning)
  const allTaskItems = [
    ...leadingRenderable.flatMap((entry) => entry.items),
    ...renderableItems
  ].filter((candidate) => threadTaskCardKind(candidate))
  const threadTasksSnapshot = useThreadTasks(
    readOnly || (!isRunning && allTaskItems.length === 0) ? '' : turn.threadId
  )
  const waitingOnThreadOffer = !readOnly && isRunning && hasPendingThreadOffer(threadTasksSnapshot, turn.id)
  const visibleThreadTasks = readOnly
    ? { offers: [], proposals: [] }
    : selectVisibleTurnThreadTasks(threadTasksSnapshot, allTaskItems)
  const hasVisibleThreadTasks = visibleThreadTasks.offers.length > 0 || visibleThreadTasks.proposals.length > 0
  const turnById = new Map<string, ConversationTurn>([
    ...leadingTurns.map((member) => [member.id, member] as const),
    [turn.id, turn]
  ])

  const previewedServer = (item: ConversationItem) => readOnly ? null : startedServer(item)

  const offersCapacityRetry = !readOnly && isLastTurn && turn.status === 'failed'
    && turn.providerError === 'serverOverloaded'
  const lastErrorItemId = turn.items.findLast((item) => item.type === 'error')?.id

  const reasoningText = (item: ConversationItem, itemRunning: boolean): string =>
    itemRunning && item.status === 'streaming' && item.id === activeItemId ? streamingReasoning : (item.reasoning ?? '')

  const renderReasoning = (item: ConversationItem, itemRunning: boolean): ReactNode => {
    if (!showThinkingContent) return null
    return <ThinkingIndicator key={item.id} reasoning={reasoningText(item, itemRunning)} />
  }

  const isBlankMessage = (entry: ResponseStreamEntry): boolean => {
    if (entry.kind !== 'item' || entry.item.type !== 'agentMessage') return false
    const live = entry.turnRunning && entry.item.status === 'streaming' && entry.item.id === activeItemId
    return (live ? streamingMessage : (entry.item.text ?? '')).trim().length === 0
  }

  const activity = getTurnActivityState(turn, renderableItems, isRunning)
  const working = showWorkingLine && isRunning && !waitingOnThreadOffer
  const thinkingLabel = turnThinkingLabel({
    items: renderableItems,
    working,
    activeItemId,
    streamingReasoning,
    waitingForAnswer: pendingUserInput != null
  })

  const lastFinalAgentMessageIndex = activity.finalIndex
  const turnCompleted = !isRunning && turn.status === 'completed'
  const windowActivity = !readOnly && !isRunning && !awaitingTasks && (turn.status === 'completed' || turn.status === 'cancelled')
  const completesResponse = turnCompleted && lastFinalAgentMessageIndex >= 0
  const footerAgentMessageId =
    completesResponse ? renderableItems[lastFinalAgentMessageIndex]?.id : null
  const responseTurnIds = [...leadingTurns.map((member) => member.id), turn.id]
  const turnCompletionContent = !completesResponse || awaitingTasks ? null
    : renderTurnCompletion ? renderTurnCompletion(responseTurnIds)
    : readOnly ? null
    : <ResponseCompletionContent threadId={turn.threadId} turnIds={responseTurnIds} />
  const nextStep = !turnCompleted ? null
    : readOnly ? transcriptNextStep : <TurnNextStep turnId={turn.id} />
  const turnFeedbackSurvey = !turnCompleted || awaitingTasks || !isLastVisibleTurn ? null
    : feedbackSurvey !== undefined ? feedbackSurvey
    : readOnly ? null : <><TurnBrowserExtensionSuggestion turn={turn} leadingTurns={leadingTurns} /><TurnFeedbackSurvey /></>
  const showsStatusSeat = isLastVisibleTurn && showsTurnStatus
  const replyStatusSeat = showsStatusSeat && footerAgentMessageId ? <TurnStatusSeat turn={turn} leadingTurns={leadingTurns} running={isRunning} inReply /> : null
  const anyOmitsWork = leadingTurns.some(turnOmitsWork) || turnOmitsWork(turn)
  const collapsesIntermediate = !awaitingTasks
    && activity.status === 'worked'
    && (lastFinalAgentMessageIndex > 0 || anyOmitsWork || (leadingTurns.length > 0 && lastFinalAgentMessageIndex === 0))

  const buildSlices = (finalStart: number, finalEnd: number, includeLeading: boolean): TurnStreamSlice[] => {
    const slices: TurnStreamSlice[] = []
    if (includeLeading) {
      leadingRenderable.forEach((member, index) => {
        slices.push({
          turn: member.turn,
          items: member.items,
          turnRunning: false,
          wakeMode: index === 0 ? 'opening' : 'continuation',
          includeWorkLoader: true
        })
      })
    }
    slices.push({
      turn,
      items: renderableItems.slice(finalStart, finalEnd),
      turnRunning: isRunning,
      wakeMode: includeLeading ? (leadingTurns.length === 0 ? 'opening' : 'continuation') : undefined,
      includeWorkLoader: includeLeading
    })
    return slices
  }

  const provisionalReplyIndex = activity.status === 'working'
    ? getProvisionalReplyIndex(renderableItems)
    : -1
  const hasUncollapsedSplit = !collapsesIntermediate && activity.status === 'worked' && !awaitingTasks && leadingTurns.length === 0 && !anyOmitsWork
  const splitIndex = collapsesIntermediate
    ? Math.max(lastFinalAgentMessageIndex, 0)
    : hasUncollapsedSplit
      ? 0
      : provisionalReplyIndex >= 0
        ? provisionalReplyIndex
        : renderableItems.length
  const intermediateEntries = activity.status
    ? buildResponseWorkEntries(buildSlices(0, splitIndex, true))
    : []
  const trailingEntries = activity.status
    ? splitIndex < renderableItems.length
      ? buildResponseWorkEntries(buildSlices(splitIndex, renderableItems.length, false))
      : []
    : buildResponseWorkEntries(buildSlices(0, renderableItems.length, true))
  const lastResponseEntry = trailingEntries.at(-1) ?? intermediateEntries.at(-1)

  const renderEntrySequence = (
    entriesToRender: ResponseStreamEntry[],
    foldState: TurnActivityDisclosureState = OPEN_DISCLOSURE_STATE
  ): ConversationRenderNode[] => {
    const nodes: ConversationRenderNode[] = []
    let i = 0

    while (i < entriesToRender.length) {
      const entry = entriesToRender[i]

      if (entry.kind === 'taskWake') {
        nodes.push({
          key: `task-wake-${entry.turnId}-${entry.notice.id}`,
          kind: 'tool',
          turnId: entry.turnId !== turn.id ? entry.turnId : undefined,
          openingWake: entry.opening,
          node: <TaskWakeLine threadId={turn.threadId} wake={entry.wake} notice={entry.notice} />
        })
      } else if (entry.kind === 'workLoader') {
        nodes.push({
          key: `turn-work-${entry.turnId}`,
          kind: 'other',
          turnId: entry.turnId !== turn.id ? entry.turnId : undefined,
          node: (
            <TurnWorkLoader
              threadId={entry.turn.threadId}
              turnId={entry.turnId}
              enabled={foldState.open}
              complete={foldState.expanded}
              cursor={entry.turn.summary?.nextCursor}
              loadItems={loadTurnItems}
            />
          )
        })
      } else {
        const { item, turnId: entryTurnId, turnRunning: entryRunning } = entry
        const nodeTurnId = entryTurnId !== turn.id ? entryTurnId : undefined
        const server = previewedServer(item)

        if (threadTaskCardKind(item)) {
          if (allTaskItems[0] === item && hasVisibleThreadTasks) {
            nodes.push({
              key: `thread-tasks-${item.id}`,
              kind: 'tool',
              turnId: nodeTurnId,
              node: <TurnThreadTaskCards offers={visibleThreadTasks.offers} proposals={visibleThreadTasks.proposals} />
            })
          }
        } else if (server) {
          nodes.push({
            key: `server-${item.id}`,
            kind: 'tool',
            turnId: nodeTurnId,
            node: <ServerPreviewCard previewKey={`${turn.threadId}:${item.id}`} threadId={turn.threadId} server={server} turnRunning={entryRunning} />
          })
        } else if (isStreamToolRunItem(item)) {
          const runEntries: Array<Extract<ResponseStreamEntry, { kind: 'item' }>> = [entry]
          while (i + 1 < entriesToRender.length) {
            const candidate = entriesToRender[i + 1]
            if (!(candidate.kind === 'item' && isStreamToolRunItem(candidate.item) && !previewedServer(candidate.item)) && !isBlankMessage(candidate)) {
              break
            }
            i++
            const next = entriesToRender[i]
            if (next.kind === 'item' && !isBlankMessage(next)) runEntries.push(next)
          }
          const isTrailingRun = entriesToRender[i] === lastResponseEntry
          const toolRun = runEntries.map((member) => member.item)
          const entryByItem = new Map(runEntries.map((member) => [member.item, member]))
          const getItemTurnId = (candidate: ConversationItem): string => entryByItem.get(candidate)?.turnId ?? turn.id
          const isItemTurnRunning = (candidate: ConversationItem): boolean => entryByItem.get(candidate)?.turnRunning ?? false
          const aggregated = planToolRunRender(toolRun, { isRunning, isTrailingRun, isItemTurnRunning })
          const runNodes = aggregated.map((aggEntry) => {
            if (aggEntry.kind === 'reasoning') {
              return renderReasoning(aggEntry.item, isItemTurnRunning(aggEntry.item))
            }
            if (aggEntry.kind === 'subagentEndings') {
              return (
                <SubAgentEndingChips
                  key={`subagent-endings-${aggEntry.items[0].id}`}
                  items={aggEntry.items}
                  parentThreadId={turn.threadId}
                />
              )
            }
            if (aggEntry.kind !== 'group' && aggEntry.kind !== 'active') {
              return renderAggregatedEntry(aggEntry, turn.threadId, getItemTurnId, isItemTurnRunning, shellRuntimeScope)
            }
            return (
              <ToolActivityRow
                key={`tools-${aggEntry.items[0].id}`}
                items={aggEntry.items}
                active={aggEntry.kind === 'active'}
                threadId={turn.threadId}
                getItemTurnId={getItemTurnId}
                isItemTurnRunning={isItemTurnRunning}
                shellRuntimeScope={shellRuntimeScope}
                renderReasoning={renderReasoning}
              />
            )
          })
          const images = toolRun.flatMap((member) => toolOutputImages(member, turn.threadId, imageReadScope))
          const singleLeadingTurnId = runEntries.every((member) => member.turnId === entryTurnId) ? nodeTurnId : undefined

          if (aggregated.every((aggEntry) => aggEntry.kind === 'reasoning')) {
            for (let index = 0; index < aggregated.length; index++) {
              const aggEntry = aggregated[index]
              if (runNodes[index] && aggEntry.kind === 'reasoning') {
                const reasoningTurnId = getItemTurnId(aggEntry.item)
                nodes.push({
                  key: aggEntry.item.id,
                  kind: 'assistant',
                  turnId: reasoningTurnId !== turn.id ? reasoningTurnId : undefined,
                  activity: [aggEntry.item],
                  node: runNodes[index]
                })
              }
            }
          } else {
            nodes.push({
              key: `tool-run-${item.id}`,
              kind: 'tool',
              turnId: singleLeadingTurnId,
              activity: toolRun,
              node: <ToolRunStack>{runNodes}</ToolRunStack>
            })
            if (images.length > 0) {
              nodes.push({
                key: `tool-images-${item.id}`,
                kind: 'tool',
                turnId: singleLeadingTurnId,
                node: <ViewedImagesRow images={images} live={isRunning} />
              })
            }
          }
        } else if (item.type === 'imageGeneration') {
          nodes.push({
            key: item.id,
            kind: 'tool',
            turnId: nodeTurnId,
            node: <ImageGenerationEntry item={item} threadId={turn.threadId} />
          })
        } else if (item.type === 'userMessage' && item.deliveryMode === 'guidance') {
          nodes.push({
            key: item.id,
            kind: 'user',
            turnId: nodeTurnId,
            node: (
              <UserMessageBlock
                messageId={item.id}
                entranceId={item.clientUserMessageId ?? item.id}
                entranceMode="fade"
                text={item.text ?? ''}
                nativeInputParts={item.nativeInputParts}
                imageDataUrls={item.imageDataUrls}
                images={item.images}
                createdAt={item.createdAt}
                triggerKind={item.triggerKind}
                triggerLabel={item.triggerLabel}
                triggerRefId={item.triggerRefId}
              />
            )
          })
        } else if (item.type === 'agentMessage') {
          const isLiveStreaming =
            entryRunning && item.status === 'streaming' && item.id === activeItemId
          const displayText = isLiveStreaming ? streamingMessage : (item.text ?? '')
          if (displayText.trim().length === 0) {
            i++
            continue
          }
          const isFooterMessage = entryTurnId === turn.id && item.id === footerAgentMessageId
          const owningTurn = turnById.get(entryTurnId) ?? turn
          nodes.push({
            key: item.id,
            kind: 'assistant',
            turnId: nodeTurnId,
            activity: item.phase === 'commentary' ? [item] : undefined,
            node: (
              <AgentMessage
                text={displayText}
                threadId={turn.threadId}
                turnId={entryTurnId}
                itemId={item.id}
                citations={citationSources}
                streaming={isLiveStreaming}
                turnRunning={entryRunning}
                createdAt={item.createdAt}
                isLastTurn={isLastTurn && entryTurnId === turn.id}
                readOnly={readOnly}
                showFooter={isFooterMessage && !awaitingTasks}
                completedGoal={isFooterMessage ? completedGoalForTurn : null}
                afterContent={isFooterMessage
                  ? <>{item.questions && <AsyncQuestionAnswerButton item={item} turn={owningTurn} />}{turnCompletionContent}{nextStep}{replyStatusSeat}{turnFeedbackSurvey}</>
                  : item.questions ? <AsyncQuestionAnswerButton item={item} turn={owningTurn} /> : undefined}
              />
            )
          })
        } else if (item.type === 'error') {
          const owningTurn = turnById.get(entryTurnId) ?? turn
          nodes.push({
            key: item.id,
            kind: 'other',
            turnId: nodeTurnId,
            node: (
              <TurnFailureNotice
                message={item.text ?? 'Unknown error'}
                providerError={owningTurn.providerError}
                retry={entryTurnId === turn.id && offersCapacityRetry && item.id === lastErrorItemId ? <CapacityRetryRow /> : undefined}
              />
            )
          })
        } else if (item.type === 'approvalCard' && (item.approvalState ?? 'pending') === 'pending') {
          nodes.push({ key: item.id, kind: 'other', turnId: nodeTurnId, node: <ApprovalCard item={item} /> })
        } else if (item.type === 'systemNotice') {
          nodes.push({
            key: item.id,
            kind: 'other',
            turnId: nodeTurnId,
            node: <SystemNoticeBlock item={item} />
          })
        }
      }

      i++
    }

    return nodes
  }

  const responseEntryKey = (entry: ResponseStreamEntry): string => {
    if (entry.kind === 'taskWake') return `task-wake-${entry.turnId}-${entry.notice.id}`
    if (entry.kind === 'workLoader') return `turn-work-${entry.turnId}`
    return entry.item.id
  }

  const isRenderableEntry = (entry: ResponseStreamEntry): boolean => {
    if (entry.kind !== 'item') return true
    const { item } = entry
    if (threadTaskCardKind(item)) return allTaskItems[0] === item && hasVisibleThreadTasks
    if (previewedServer(item)) return true
    if (item.type === 'reasoningContent') return showThinkingContent
    if (item.type === 'agentMessage') return !isBlankMessage(entry)
    if (item.type === 'approvalCard') return (item.approvalState ?? 'pending') === 'pending'
    return isStreamToolRunItem(item)
      || item.type === 'imageGeneration'
      || (item.type === 'userMessage' && item.deliveryMode === 'guidance')
      || item.type === 'error'
      || item.type === 'systemNotice'
  }

  const entryRenderKind = (entry: ResponseStreamEntry): ConversationRenderNode['kind'] => {
    if (entry.kind === 'taskWake') return 'tool'
    if (entry.kind === 'workLoader') return 'other'
    const { item } = entry
    if (item.type === 'userMessage' && item.deliveryMode === 'guidance' && !isMidTurnSubAgentEnding(item)) return 'user'
    if (item.type === 'agentMessage' || item.type === 'reasoningContent') return 'assistant'
    if (item.type === 'error' || item.type === 'approvalCard' || item.type === 'systemNotice') return 'other'
    return 'tool'
  }

  const foldSliceFirstKey = (slice: readonly ResponseStreamEntry[]): string | undefined => {
    for (const entry of slice) {
      if (isRenderableEntry(entry)) return `fold-${responseEntryKey(entry)}`
    }
    return undefined
  }

  const foldSliceHasWork = (slice: readonly ResponseStreamEntry[]): boolean => {
    for (const entry of slice) {
      if (!isRenderableEntry(entry)) continue
      if (entry.kind === 'taskWake' && entry.opening) continue
      if (entryRenderKind(entry) === 'user') continue
      return true
    }
    return false
  }

  const foldSliceLastKind = (slice: readonly ResponseStreamEntry[]): ConversationRenderNode['kind'] | undefined => {
    for (let idx = slice.length - 1; idx >= 0; idx--) {
      const entry = slice[idx]
      if (!isRenderableEntry(entry)) continue
      if (entry.kind === 'item' && entry.item.type === 'reasoningContent') {
        for (let j = idx - 1; j >= 0; j--) {
          const prev = slice[j]
          if (isBlankMessage(prev)) continue
          if (prev.kind !== 'item' || !isStreamToolRunItem(prev.item) || previewedServer(prev.item)) break
          if (prev.item.type !== 'reasoningContent') return 'tool'
        }
        return 'assistant'
      }
      return entryRenderKind(entry)
    }
    return undefined
  }

  const renderNodes: ConversationRenderNode[] = []

  if (activity.status) {
    const pinnedIndices = collapsesIntermediate
      ? collectPinnedIntermediateEntryIndices(intermediateEntries, !readOnly, hasVisibleThreadTasks)
      : []
    const timelineSlices = splitActivityTimelineSlices(intermediateEntries, pinnedIndices)
    const hasFoldableWork = anyOmitsWork
      || timelineSlices.some((slice) => slice.kind === 'fold' && foldSliceHasWork(slice.items))
    const taskWake = getTaskWake(leadingTurns[0] ?? turn)
    const showActivitySummary = hasFoldableWork || taskWake != null || activity.status === 'stopped'

    if (showActivitySummary) {
      const summaryCollapsible = collapsesIntermediate && hasFoldableWork
      const hasSummaryBody = hasFoldableWork || timelineSlices.some((slice) =>
        slice.kind === 'pinned' ? isRenderableEntry(slice.item) : foldSliceFirstKey(slice.items) !== undefined
      )
      let lastTimelineKind: ConversationRenderNode['kind'] | undefined
      for (let idx = timelineSlices.length - 1; idx >= 0; idx--) {
        const slice = timelineSlices[idx]
        lastTimelineKind = slice.kind === 'pinned'
          ? (isRenderableEntry(slice.item) ? entryRenderKind(slice.item) : undefined)
          : foldSliceLastKind(slice.items)
        if (lastTimelineKind !== undefined) break
      }

      const buildTimeline = (state: TurnActivityDisclosureState): ActivityTimelineEntry<ConversationRenderNode>[] => {
        const entries: ActivityTimelineEntry<ConversationRenderNode>[] = []
        for (const slice of timelineSlices) {
          if (slice.kind === 'pinned') {
            for (const pinnedNode of renderEntrySequence([slice.item], state)) {
              entries.push({ kind: 'pinned', node: pinnedNode })
            }
            continue
          }
          const key = foldSliceFirstKey(slice.items)
          if (!key) continue
          if (!state.mounted) {
            entries.push({ kind: 'fold', key, nodes: [] })
          } else {
            const segmentNodes = renderEntrySequence(slice.items, state)
            if (segmentNodes.length > 0) {
              entries.push({ kind: 'fold', key, nodes: segmentNodes })
            }
          }
        }
        return entries
      }

      renderNodes.push({
        key: `turn-activity-${turn.id}`,
        kind: 'other',
        lastKind: lastTimelineKind,
        node: (
          <TurnActivitySummary
            status={activity.status}
            collapsible={summaryCollapsible}
            threadId={turn.threadId} turnId={turn.id}
            startedAt={responseStartedAt(leadingTurns, turn.startedAt)} completedAt={activity.completedAt}
            taskWake={taskWake}
            responseTurnIds={leadingTurns.length > 0 ? responseTurnIds : undefined}
            renderBody={hasSummaryBody ? state => renderFoldableTimeline(state, buildTimeline(state)) : undefined}
          />
        )
      })
      renderNodes.push(...renderEntrySequence(trailingEntries))
    } else {
      renderNodes.push(...renderEntrySequence([...intermediateEntries, ...trailingEntries]))
    }
  } else {
    renderNodes.push(...renderEntrySequence(trailingEntries))
  }

  if (systemLabel) {
    renderNodes.push({
      key: 'system-status',
      kind: 'other',
      node: <SystemStatusDivider labelKey={systemLabel} />
    })
  }

  const lastNode = renderNodes.at(-1)
  const lastKind = lastNode && (lastNode.lastKind ?? lastNode.kind)

  const hasMatchingErrorItem = turn.status === 'failed' && turn.error != null && turn.items.some(
    (item) => item.type === 'error' &&
      normalizedErrorMessage(item.text) === normalizedErrorMessage(turn.error)
  )

  if (!systemLabel && leadingTurns.length === 0 && isEmptyCompletedTurn(turn, hasFileChanges)) return null

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--conversation-tool-assistant-gap)' }}>
      <ActivityWindowing.Provider value={windowActivity}>
        <ConversationNodeFlow nodes={renderNodes} />
      </ActivityWindowing.Provider>

      {turn.status === 'failed' && turn.error && !hasMatchingErrorItem && (
        <TurnFailureNotice
          message={turn.error}
          providerError={turn.providerError}
          retry={offersCapacityRetry && lastErrorItemId === undefined ? <CapacityRetryRow /> : undefined}
        />
      )}

      {!footerAgentMessageId && nextStep}

      {showsStatusSeat && !footerAgentMessageId && <TurnStatusSeat turn={turn} leadingTurns={leadingTurns} running={isRunning} />}

      {!footerAgentMessageId && turnFeedbackSurvey}

      <TurnWorkingLine
        turnId={turn.id}
        working={working}
        label={thinkingLabel}
        keepSpace={isLastVisibleTurn}
        afterTool={lastKind === 'tool'}
        tasksThreadId={isLastVisibleTurn && showsTurnStatus ? turn.threadId : null}
      />
    </div>
  )
})

function shouldHideCoordinationTool(item: ConversationItem, turnRunning: boolean): boolean {
  if (!isToolLikeItemType(item.type)) return false
  if (item.presentation?.presentationId === CORE_TOOL_PRESENTATION_IDS.requestUserInputAsync) return true
  if (isWrapUpItem(item)) return true
  if (resolveToolKind(item) === 'writeStdin') return !isToolExecutionFailure(item)
  return item.presentation?.presentationId === 'core.request-user-input'
    && isToolItemLive(item, { turnRunning })
}

function ToolRunStack({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div
      data-testid="tool-run-stack"
      style={toolRunStackStyle}
    >
      {children}
    </div>
  )
}

function renderAggregatedEntry(
  entry: Extract<AggregatedToolCall, { kind: 'single' | 'subagents' }>,
  threadId: string,
  getItemTurnId: (item: ConversationItem) => string,
  isItemTurnRunning: (item: ConversationItem) => boolean,
  shellRuntimeScope: ShellRuntimeScope
): ReactNode {
  if (entry.kind === 'single') {
    const itemTurnId = getItemTurnId(entry.item)
    const itemRunning = isItemTurnRunning(entry.item)
    return getSubAgentChipDisplay(entry.item) != null ? (
      <SubAgentGroupChips
        key={entry.item.id}
        items={[entry.item]}
        threadId={threadId}
        turnId={itemTurnId}
        turnRunning={itemRunning}
        shellRuntimeScope={shellRuntimeScope}
      />
    ) : (
      <ToolItemRow
        key={entry.item.id}
        item={entry.item}
        threadId={threadId}
        turnId={itemTurnId}
        turnRunning={itemRunning}
        shellRuntimeScope={shellRuntimeScope}
      />
    )
  }
  return (
    <SubAgentGroupChips
      key={`tools-${entry.items[0].id}`}
      items={entry.items}
      threadId={threadId}
      turnId={getItemTurnId(entry.items[0])}
      turnRunning={entry.items.some(isItemTurnRunning)}
      shellRuntimeScope={shellRuntimeScope}
    />
  )
}

function ToolItemRow(props: ComponentProps<typeof ToolCallCard>): JSX.Element {
  return props.item.type === 'webSearch' ? <WebSearchItemRow item={props.item} /> : <ToolCallCard {...props} />
}

const toolRunStackStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--conversation-tool-run-gap)'
}

interface ToolActivityRowProps {
  items: ConversationItem[]
  active: boolean
  threadId: string
  getItemTurnId: (item: ConversationItem) => string
  isItemTurnRunning: (item: ConversationItem) => boolean
  shellRuntimeScope: ShellRuntimeScope
  renderReasoning: (item: ConversationItem, itemRunning: boolean) => ReactNode
}

function ToolActivityRow(props: ToolActivityRowProps): JSX.Element {
  const { items, active, threadId, isItemTurnRunning } = props
  const locale = useLocale()
  const tools = items.filter((item) => item.type !== 'reasoningContent')
  const itemDiffs = useTranscriptWriteItemDiffs(tools)
  const [expanded, setExpanded] = useState(false)
  const revealNonce = useToolCallRevealTarget((target) =>
    target.threadId === threadId && items.some((item) => item.toolCallId === target.callId) ? target.nonce : null)
  useEffect(() => {
    if (revealNonce != null) setExpanded(true)
  }, [revealNonce])
  const liveTool = active ? tools.findLast((item) => isToolItemLive(item, { turnRunning: isItemTurnRunning(item) })) : undefined
  const working = liveTool != null
  const iconItem = liveTool ?? getToolGroupIconItem(tools)
  const rowIcon = iconItem ? getToolRowIcon(iconItem) : undefined
  const { label, icon, item: heldIconItem, working: heldWorking } = useHeldRowHeader({
    label: liveTool ? formatActiveToolLabel(liveTool, locale)
      : formatToolGroupLabel(tools, locale, itemDiffs),
    icon: rowIcon,
    item: iconItem,
    working
  }, active)

  const headerKey = `${heldIconItem?.id ?? ''}:${heldWorking ? 'live' : 'rest'}`
  const imageIconKey = useToolRowImageIconKey(heldIconItem, heldWorking)
  const iconKey = !heldIconItem || !icon
    ? 'none'
    : imageIconKey
      ? imageIconKey
      : heldWorking && icon.motion
        ? `motion:${icon.motion}`
        : `static:${getIconComponentId(icon.icon)}:${icon.tone ?? ''}`

  return (
    <ToolDisclosure
      expanded={expanded}
      onToggle={() => setExpanded((v) => !v)}
      icon={icon}
      live={heldWorking}
      iconNode={heldIconItem && icon ? (
        <ToolIconHandoff iconKey={iconKey}>
          <ToolRowPluginIcon item={heldIconItem} fallback={icon} live={heldWorking} />
        </ToolIconHandoff>
      ) : undefined}
      title={(
        <ToolLabelHandoff handoffKey={headerKey} label={label} active={heldWorking}>
          <RunningShimmer active={heldWorking} className="dc-tool-row-running-label">{label}</RunningShimmer>
        </ToolLabelHandoff>
      )}
    >
      <ToolActivityChildren {...props} open={expanded} />
    </ToolDisclosure>
  )
}

function ToolActivityChildren({
  items, open, threadId, getItemTurnId, isItemTurnRunning, shellRuntimeScope, renderReasoning
}: ToolActivityRowProps & { open: boolean }): JSX.Element {
  const rows = items.map(item => ({
    key: item.id,
    activity: [item],
    node: item.type === 'reasoningContent' ? renderReasoning(item, isItemTurnRunning(item)) : (
      <ToolItemRow
        key={item.id}
        item={item}
        threadId={threadId}
        turnId={getItemTurnId(item)}
        turnRunning={isItemTurnRunning(item)}
        shellRuntimeScope={shellRuntimeScope}
      />
    )
  })).filter(row => row.node != null)
  return (
    <div className="dc-tool-children">
      <ActivityWindows rows={rows} open={open} />
    </div>
  )
}

interface RowHeader {
  label: string
  icon?: ToolRowIcon
  item?: ConversationItem
  working: boolean
}

function sameRowHeader(a: RowHeader, b: RowHeader): boolean {
  return a.label === b.label
    && a.icon?.icon === b.icon?.icon
    && a.icon?.tone === b.icon?.tone
    && a.icon?.motion === b.icon?.motion
    && a.item?.id === b.item?.id
    && a.working === b.working
}

function useHeldRowHeader(header: RowHeader, hold: boolean): RowHeader {
  const [held, setHeld] = useState(header)
  const shownAt = useRef(Date.now())
  const settleAt = useRef<number | null>(null)

  useEffect(() => {
    const now = Date.now()
    if (hold && held.working && !header.working) {
      if (settleAt.current === null) settleAt.current = now + SETTLE_GRACE_MS
    } else {
      settleAt.current = null
    }
    if (sameRowHeader(header, held)) return
    const show = (): void => {
      shownAt.current = Date.now()
      settleAt.current = null
      setHeld(header)
    }
    const wait = Math.max(shownAt.current + LABEL_HOLD_MS, settleAt.current ?? 0) - now
    if (!hold || wait <= 0) {
      show()
      return
    }
    const timer = setTimeout(show, wait)
    return () => clearTimeout(timer)
  }, [header, held, hold])

  return hold ? held : header
}

/** A side chat shows its message to the main thread, which other threads hide like any successful SendMessage. */
function isSideChatMainMessageItem(item: ConversationItem): boolean {
  const plan = resolveCoreFallbackPlan(item)
  return plan?.family === 'subagent' && isSideChatMainMessage(plan.options.operation, item.arguments)
}

function isDefaultRenderableItem(item: ConversationItem): boolean {
  if (isMidTurnTaskNotice(item) && !isMidTurnSubAgentEnding(item)) return false
  if (isCodeModeExecItem(item)) return false
  if (isThreadActionToolItem(item) && parseThreadToolAction(item) != null) return false
  const plan = resolveCoreFallbackPlan(item)
  if (plan?.family === 'todo') return false
  if (plan?.family === 'subagent') {
    const operation = plan.options.operation
    if (operation !== 'spawn' && operation !== 'sendMessage' && !isToolExecutionFailure(item)) return false
  }
  return (
    (item.type !== 'userMessage' || item.deliveryMode === 'guidance')
    && item.type !== 'toolResult'
    && item.type !== 'commandExecution'
    && item.type !== 'toolExecution'
  )
}

function hydrateToolCallItems(items: ConversationItem[]): ConversationItem[] {
  const resultByCallId = new Map<string, ConversationItem>()
  const commandExecutionByCallId = new Map<string, ConversationItem>()
  const toolExecutionByCallId = new Map<string, ConversationItem>()

  for (const item of items) {
    if (item.type === 'toolResult' && item.toolCallId) {
      resultByCallId.set(item.toolCallId, item)
    } else if (item.type === 'commandExecution' && item.toolCallId) {
      commandExecutionByCallId.set(item.toolCallId, item)
    } else if (item.type === 'toolExecution' && item.toolCallId) {
      toolExecutionByCallId.set(item.toolCallId, item)
    }
  }

  if (resultByCallId.size === 0 && commandExecutionByCallId.size === 0 && toolExecutionByCallId.size === 0) {
    return items
  }

  return items.map((item) => {
    if (item.type !== 'toolCall' || !item.toolCallId) return item

    const resultItem = resultByCallId.get(item.toolCallId)
    const commandExecution = commandExecutionByCallId.get(item.toolCallId)
    const toolExecution = toolExecutionByCallId.get(item.toolCallId)
    let hydrated = item

    if (toolExecution) {
      const resultPreview = toolExecution.executionStatus === 'failed'
        ? toolExecution.errorMessage ?? toolExecution.resultPreview ?? hydrated.resultPreview
        : toolExecution.resultPreview ?? toolExecution.errorMessage ?? hydrated.resultPreview
      hydrated = {
        ...hydrated,
        status: 'completed',
        result: hydrated.result ?? resultPreview,
        resultPreview,
        success: toolExecution.success ?? hydrated.success,
        errorMessage: toolExecution.errorMessage ?? hydrated.errorMessage,
        executionStatus: toolExecution.executionStatus ?? hydrated.executionStatus,
        duration: toolExecution.duration
          ?? hydrated.duration
          ?? computeItemDurationMs(hydrated.createdAt, toolExecution.completedAt),
        completedAt: toolExecution.completedAt ?? hydrated.completedAt
      }
    }

    if (resultItem) {
      hydrated = {
        ...hydrated,
        status: 'completed',
        result: resultItem.result ?? hydrated.result,
        structuredResult: resultItem.structuredResult ?? hydrated.structuredResult,
        contentItems: resultItem.contentItems ?? hydrated.contentItems,
        success: resultItem.success ?? hydrated.success ?? true,
        errorCode: resultItem.errorCode ?? hydrated.errorCode,
        outputDeferred: resultItem.outputDeferred ? true : undefined,
        duration: hydrated.duration ?? computeItemDurationMs(hydrated.createdAt, resultItem.completedAt),
        completedAt: resultItem.completedAt ?? hydrated.completedAt
      }
    }

    if (commandExecution) {
      const terminalHandedOff = commandExecution.executionStatus === 'inProgress' && Boolean(commandExecution.terminalSessionId)
      const staleInProgressCommand =
        commandExecution.executionStatus === 'inProgress'
        && isTerminalExecutionStatus(hydrated.executionStatus)
      const terminalPreviewOutput =
        staleInProgressCommand && !commandExecution.aggregatedOutput
          ? (hydrated.aggregatedOutput && hydrated.aggregatedOutput.length > 0
              ? hydrated.aggregatedOutput
              : hydrated.resultPreview ?? hydrated.result)
          : undefined
      hydrated = {
        ...hydrated,
        status: commandExecution.status === 'completed' ? 'completed' : hydrated.status,
        command: commandExecution.command ?? hydrated.command,
        workingDirectory: commandExecution.workingDirectory ?? hydrated.workingDirectory,
        commandSource: commandExecution.commandSource ?? hydrated.commandSource,
        aggregatedOutput: terminalPreviewOutput
          ?? commandExecution.aggregatedOutput
          ?? hydrated.aggregatedOutput,
        exitCode: commandExecution.exitCode ?? hydrated.exitCode,
        executionStatus: staleInProgressCommand
          ? hydrated.executionStatus
          : commandExecution.executionStatus ?? hydrated.executionStatus,
        terminalRunning: commandExecution.status === 'completed' ? false : hydrated.terminalRunning ?? (terminalHandedOff || undefined),
        terminalBackgrounded: terminalHandedOff || hydrated.terminalBackgrounded,
        terminalSessionId: commandExecution.terminalSessionId ?? hydrated.terminalSessionId,
        outputDeferred: commandExecution.outputDeferred
          ? true
          : (!commandExecution.aggregatedOutput && resultItem?.outputDeferred ? true : undefined),
        duration: commandExecution.duration
          ?? hydrated.duration
          ?? computeItemDurationMs(hydrated.createdAt, commandExecution.completedAt),
        completedAt: commandExecution.completedAt ?? hydrated.completedAt
      }
    }

    return hydrated
  })
}

function isTerminalExecutionStatus(status: ConversationItem['executionStatus'] | undefined): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled'
}

function computeItemDurationMs(
  createdAt: string | undefined,
  completedAt: string | undefined
): number | undefined {
  if (!createdAt || !completedAt) return undefined
  const startMs = Date.parse(createdAt)
  const endMs = Date.parse(completedAt)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return undefined
  return endMs - startMs
}
