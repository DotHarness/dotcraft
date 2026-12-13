import { memo, useEffect, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode } from 'react'
import { AsyncQuestionAnswerButton } from './AsyncQuestionDock'
import { Image as ImageIcon } from 'lucide-react'
import type { ConversationItem, ConversationTurn } from '../../types/conversation'
import { isToolLikeItemType } from '../../types/conversation'
import { ThinkingIndicator } from './ThinkingIndicator'
import { TurnWorkingLine } from './TurnWorkingLine'
import { TurnStatusSeat } from './TurnStatusSeat'
import { turnThinkingLabel } from './turnThinkingStatus'
import { ToolCallCard, type ShellRuntimeScope } from './ToolCallCard'
import { AgentMessage } from './AgentMessage'
import { TurnActivityFold, TurnActivitySummary, type TurnActivityDisclosureState } from './TurnActivitySummary'
import { getTaskWake, getTurnActivityState } from './turnActivityModel'
import {
  buildActivityTimeline,
  collectGuidanceUserIndices,
  collectPinnedIntermediateIndices,
  isGuidanceUserMessage,
  resolveCoreFallbackPlan,
  type ActivityTimelineEntry
} from './turnActivityTimeline'
import { ResponseCompletionContent } from './ResponseCompletionContent'
import { TurnNextStep } from './TurnNextStep'
import { isThreadActionToolItem, isWrapUpItem, parseThreadToolAction, threadTaskCardKind } from '../../utils/threadToolDisplay'
import { TurnThreadTaskCards } from './threadTasks/TurnThreadTaskCards'
import { ApprovalCard } from './ApprovalCard'
import { SystemNoticeBlock } from './SystemNoticeBlock'
import { SystemStatusDivider } from './SystemStatusDivider'
import { UserMessageBlock } from './UserMessageBlock'
import { ImageGenerationStatus } from './ImageGenerationStatus'
import { WebSearchItemRow } from './WebSearchItemRow'
import { useWebCitationSources } from './useWebCitationSources'
import { getToolOutputImages, ToolOutputImageGallery, useGeneratedOutputImage, type ToolOutputImageItem } from './ToolOutputImageGallery'
import { planToolRunRender } from '../../utils/toolCallAggregation'
import type { AggregatedToolCall } from '../../utils/toolCallAggregation'
import { isToolItemLive } from '../../utils/toolCallAggregation'
import { getToolRowIcon, isToolExecutionFailure, type ToolRowIcon } from '../../utils/toolCallDisplay'
import { isCodeModeExecItem } from '../../utils/codeModeExec'
import { useConversationStore } from '../../stores/conversationStore'
import { useUIStore } from '../../stores/uiStore'
import { useSideChatStore } from '../../stores/sideChatStore'
import { useThreadStore } from '../../stores/threadStore'
import { useHasPendingThreadOffer } from '../../stores/threadTasksStore'
import { findSideChat } from '../../utils/sideChat'
import { isSideChatMainMessage } from './SideChatMainMessageRow'
import { useDesktopPluginRegistry } from '../../plugins/desktopPluginRegistry'
import { ToolDisclosure } from './ToolDisclosure'
import { ToolIconHandoff } from './ToolIconHandoff'
import { ToolRowPluginIcon } from './ToolRowPluginIcon'
import { ToolLabelHandoff } from './ToolLabelHandoff'
import { useToolPluginIconUrl } from '../../utils/mcpPluginIcon'
import { useToolCallRevealTarget } from '../../stores/toolCallRevealStore'
import { useTranscriptItemDiffs, useTranscriptTurnHasFileChanges } from './transcriptDiffs'
import { isMidTurnTaskNotice } from '../../utils/visibleUserMessage'
import { isEmptyCompletedTurn } from '../../utils/turnPresentation'
import { getSubAgentChipDisplay, SubAgentEndingChips } from './SubAgentChips'
import { isMidTurnSubAgentEnding, subAgentEndingInterrupted } from '../../utils/subAgentEndings'
import { SubAgentGroupChips } from './SubAgentGroupChips'
import { useLocale } from '../../contexts/LocaleContext'
import { translate } from '../../../shared/locales'
import { formatActiveToolLabel, formatToolGroupLabel, getToolGroupIconItem } from '../../utils/toolGroupLabel'
import { RunningShimmer } from '../ui/RunningShimmer'
import { CORE_TOOL_PRESENTATION_IDS } from '../../utils/toolRendererRegistry'
import { resolveToolKind } from '../../utils/toolKind'
import { CapacityRetryRow } from './CapacityRetryRow'
import { TurnFailureNotice } from './TurnFailureNotice'
import { TurnWorkLoader, type TurnItemsExpansionLoader } from './TurnWorkLoader'
import { ResponseLeadingTurn, ResponseLeadingTurns, TaskWakeLine } from './ResponseLeadingTurn'
import { responseStartedAt } from './responseRuns'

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
  renderTurnCompletion?: (turnIds: readonly string[]) => ReactNode
  loadTurnItems?: TurnItemsExpansionLoader
  leadingTurns?: readonly ConversationTurn[]
  embedded?: { open: boolean; expanded: boolean; mounted: boolean; collapsible: boolean; wakeLine: boolean }
}

const NO_TURNS: readonly ConversationTurn[] = []

type ConversationNodeKind = 'assistant' | 'tool' | 'user' | 'other'

function normalizedErrorMessage(message: string | undefined): string {
  return (message ?? '').trim()
}

interface ConversationRenderNode {
  key: string
  kind: ConversationNodeKind
  lastKind?: ConversationNodeKind
  node: ReactNode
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
  renderTurnCompletion,
  loadTurnItems,
  leadingTurns = NO_TURNS,
  embedded
}: AgentResponseBlockProps): JSX.Element | null {
  useDesktopPluginRegistry((state) => state.toolRenderers)
  const pendingUserInput = useConversationStore((s) => s.pendingUserInput)
  const activeItemIdFromStore = useConversationStore((s) => s.activeItemId)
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
  const citationSources = useWebCitationSources(turn, streamingMessage)

  const inSideChat = useSideChatStore((state) => findSideChat(state.chats, turn.threadId) != null)
  const waitingOnThreadOffer = useHasPendingThreadOffer(readOnly || !isRunning ? '' : turn.threadId, turn.id)
  const renderableItems = hydrateToolCallItems(turn.items)
    .filter((item) => item.systemNotice?.kind !== 'contextHandoff' && !shouldHideCoordinationTool(item, isRunning))
    .filter((item) => isDefaultRenderableItem(item) || (inSideChat && isSideChatMainMessageItem(item)))

  const offersCapacityRetry = !readOnly && isLastTurn && turn.status === 'failed'
    && turn.providerError === 'serverOverloaded'
  const lastErrorItemId = turn.items.findLast((item) => item.type === 'error')?.id

  const reasoningText = (item: ConversationItem): string =>
    isRunning && item.status === 'streaming' && item.id === activeItemId ? streamingReasoning : (item.reasoning ?? '')

  const renderReasoning = (item: ConversationItem): ReactNode => {
    if (!showThinkingContent) return null
    return <ThinkingIndicator key={item.id} reasoning={reasoningText(item)} />
  }

  const isBlankMessage = (item: ConversationItem): boolean => {
    if (item.type !== 'agentMessage') return false
    const live = isRunning && item.status === 'streaming' && item.id === activeItemId
    return (live ? streamingMessage : (item.text ?? '')).trim().length === 0
  }

  const renderToolRunEntry = (entry: AggregatedToolCall): ReactNode => {
    if (entry.kind === 'reasoning') return renderReasoning(entry.item)
    if (entry.kind !== 'group' && entry.kind !== 'active') {
      return renderAggregatedEntry(entry, turn.threadId, turn.id, isRunning, shellRuntimeScope)
    }
    return (
      <ToolActivityRow
        key={`tools-${entry.items[0].id}`}
        items={entry.items}
        active={entry.kind === 'active'}
        threadId={turn.threadId}
        turnId={turn.id}
        turnRunning={isRunning}
        shellRuntimeScope={shellRuntimeScope}
        renderReasoning={renderReasoning}
      />
    )
  }

  const renderItemSequence = (
    itemsToRender: ConversationItem[]
  ): ConversationRenderNode[] => {
    const nodes: ConversationRenderNode[] = []
    let i = 0

    while (i < itemsToRender.length) {
      const item = itemsToRender[i]

      if (threadTaskCardKind(item)) {
        const taskItems = renderableItems.filter((candidate) => threadTaskCardKind(candidate))
        if (taskItems[0] === item && !readOnly) {
          nodes.push({ key: `thread-tasks-${item.id}`, kind: 'tool', node: <TurnThreadTaskCards threadId={turn.threadId} items={taskItems} /> })
        }
      } else if (isToolRunItem(item)) {
        const toolRun: ConversationItem[] = [item]
        while (i + 1 < itemsToRender.length && (isToolRunItem(itemsToRender[i + 1]) || isBlankMessage(itemsToRender[i + 1]))) {
          i++
          if (!isBlankMessage(itemsToRender[i])) toolRun.push(itemsToRender[i])
        }
        const isTrailingRun = itemsToRender[i] === renderableItems[renderableItems.length - 1]
        const entries = planToolRunRender(toolRun, { isRunning, isTrailingRun })
        const runNodes = entries.map(renderToolRunEntry)
        const images = getToolOutputImages(toolRun)

        if (entries.every((entry) => entry.kind === 'reasoning')) {
          entries.forEach((entry, index) => {
            if (runNodes[index] && entry.kind === 'reasoning') {
              nodes.push({ key: entry.item.id, kind: 'assistant', node: runNodes[index] })
            }
          })
        } else {
          nodes.push({
            key: `tool-run-${item.id}`,
            kind: 'tool',
            node: <ToolRunStack>{runNodes}</ToolRunStack>
          })
          if (images.length > 0) {
            nodes.push({
              key: `tool-images-${item.id}`,
              kind: 'tool',
              node: <ImageViewRow images={images} />
            })
          }
        }
      } else if (item.type === 'imageGeneration') {
        nodes.push({
          key: item.id,
          kind: 'tool',
          node: <ImageGenerationEntry item={item} />
        })
      } else if (isMidTurnSubAgentEnding(item)) {
        const endings = [item]
        while (
          i + 1 < itemsToRender.length
          && isMidTurnSubAgentEnding(itemsToRender[i + 1])
          && subAgentEndingInterrupted(itemsToRender[i + 1]) === subAgentEndingInterrupted(item)
        ) {
          endings.push(itemsToRender[++i])
        }
        nodes.push({
          key: `subagent-endings-${item.id}`,
          kind: 'tool',
          node: <SubAgentEndingChips items={endings} parentThreadId={turn.threadId} />
        })
      } else if (item.type === 'userMessage' && item.deliveryMode === 'guidance') {
        nodes.push({
          key: item.id,
          kind: 'user',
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
          isRunning && item.status === 'streaming' && item.id === activeItemId
        const displayText = isLiveStreaming ? streamingMessage : (item.text ?? '')
        if (displayText.trim().length === 0) {
          i++
          continue
        }
        const isFooterMessage = item.id === footerAgentMessageId
        nodes.push({
          key: item.id,
          kind: 'assistant',
          node: (
            <AgentMessage
              text={displayText}
              threadId={turn.threadId}
              turnId={turn.id}
              itemId={item.id}
              citations={citationSources}
              streaming={isLiveStreaming}
              turnRunning={isRunning}
              createdAt={item.createdAt}
              isLastTurn={isLastTurn}
              readOnly={readOnly}
              showFooter={isFooterMessage && !awaitingTasks}
              completedGoal={isFooterMessage ? completedGoalForTurn : null}
              afterContent={isFooterMessage
                ? <>{item.questions && <AsyncQuestionAnswerButton item={item} turn={turn} />}{turnCompletionContent}{replyStatusSeat}</>
                : item.questions ? <AsyncQuestionAnswerButton item={item} turn={turn} /> : undefined}
            />
          )
        })
      } else if (item.type === 'error') {
        nodes.push({
          key: item.id,
          kind: 'other',
          node: (
            <TurnFailureNotice
              message={item.text ?? 'Unknown error'}
              providerError={turn.providerError}
              retry={offersCapacityRetry && item.id === lastErrorItemId ? <CapacityRetryRow /> : undefined}
            />
          )
        })
      } else if (item.type === 'approvalCard' && (item.approvalState ?? 'pending') === 'pending') {
        nodes.push({ key: item.id, kind: 'other', node: <ApprovalCard item={item} /> })
      } else if (item.type === 'systemNotice') {
        nodes.push({
          key: item.id,
          kind: 'other',
          node: <SystemNoticeBlock item={item} />
        })
      }

      i++
    }

    return nodes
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
  const completesResponse = turnCompleted && lastFinalAgentMessageIndex >= 0
  const footerAgentMessageId =
    completesResponse && !embedded ? renderableItems[lastFinalAgentMessageIndex]?.id : null
  const responseTurnIds = [...leadingTurns.map((member) => member.id), turn.id]
  const turnCompletionContent = !completesResponse || embedded ? null
    : awaitingTasks ? <TurnNextStep turnId={turn.id} />
    : renderTurnCompletion ? renderTurnCompletion(responseTurnIds)
    : <ResponseCompletionContent threadId={turn.threadId} turnIds={responseTurnIds} lastTurnId={turn.id} />
  const showsStatusSeat = isLastVisibleTurn && showsTurnStatus && !embedded
  const replyStatusSeat = showsStatusSeat && footerAgentMessageId ? <TurnStatusSeat turn={turn} leadingTurns={leadingTurns} running={isRunning} inReply /> : null
  const omitsWork = turn.summary != null && turn.summary.itemCount > turn.items.length
  const collapsesIntermediate = !awaitingTasks
    && activity.status === 'worked'
    && (lastFinalAgentMessageIndex > 0 || omitsWork || (leadingTurns.length > 0 && lastFinalAgentMessageIndex === 0))
  const taskWake = leadingTurns.length > 0 || embedded?.wakeLine ? getTaskWake(turn) : null
  const continuationWake = taskWake?.message ? null : taskWake
  const wakeNotice = continuationWake && turn.items.find((item) => item.type === 'userMessage')
  const wakeLine = continuationWake && wakeNotice
    ? <TaskWakeLine threadId={turn.threadId} wake={continuationWake} notice={wakeNotice} />
    : null
  const leadingWork = (state: TurnActivityDisclosureState, collapsible: boolean): ReactNode => leadingTurns.map((leadingTurn, index) => (
    <ResponseLeadingTurn key={leadingTurn.id} turnId={leadingTurn.id}>
      <AgentResponseBlock
        turn={leadingTurn}
        embedded={{ ...state, collapsible, wakeLine: index > 0 }}
        shellRuntimeScope={shellRuntimeScope}
        readOnly={readOnly}
        renderTurnCompletion={renderTurnCompletion}
        loadTurnItems={loadTurnItems}
      />
    </ResponseLeadingTurn>
  ))
  const renderWorkLoader = (state: { open: boolean; expanded: boolean }): ReactNode => (
    omitsWork ? (
      <TurnWorkLoader
        threadId={turn.threadId}
        turnId={turn.id}
        enabled={state.open}
        complete={state.expanded}
        cursor={turn.summary?.nextCursor}
        loadItems={loadTurnItems}
      />
    ) : null
  )

  if (embedded?.collapsible) {
    const pinnedGuidanceIndices = collectGuidanceUserIndices(renderableItems)
    const timeline = buildActivityTimeline(renderableItems, pinnedGuidanceIndices, renderItemSequence)
    return (
      <div style={conversationFlowStyle}>
        {renderFoldableTimeline({
          state: embedded,
          timeline,
          leading: wakeLine,
          loader: renderWorkLoader(embedded)
        })}
      </div>
    )
  }

  const renderNodes: ConversationRenderNode[] = []

  if (activity.status && !embedded) {
    const splitIndex = collapsesIntermediate ? Math.max(lastFinalAgentMessageIndex, 0)
      : activity.status === 'worked' && !awaitingTasks ? 0 : renderableItems.length
    const pinnedIndices = collapsesIntermediate ? collectPinnedIntermediateIndices(renderableItems, splitIndex) : []
    const timeline = buildActivityTimeline(renderableItems.slice(0, splitIndex), pinnedIndices, renderItemSequence)
    const leadingHasPinnedGuidance = collapsesIntermediate
      && leadingTurns.some((leadingTurn) => leadingTurn.items.some(isGuidanceUserMessage))
    const hasFoldableWork = timeline.some((entry) => entry.kind === 'fold') || leadingTurns.length > 0 || omitsWork
    const summaryCollapsible = collapsesIntermediate && hasFoldableWork
    const hasSummaryBody = hasFoldableWork || timeline.length > 0
    const lastTimelineEntry = timeline.at(-1)
    const lastTimelineKind = lastTimelineEntry?.kind === 'pinned'
      ? lastTimelineEntry.node.kind
      : lastTimelineEntry?.nodes.at(-1)?.kind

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
          taskWake={getTaskWake(leadingTurns[0] ?? turn)}
          responseTurnIds={leadingTurns.length > 0 ? responseTurnIds : undefined}
          renderBody={hasSummaryBody ? (state) => renderFoldableTimeline({
            state,
            timeline,
            unfoldedLeading: leadingHasPinnedGuidance ? leadingWork(state, summaryCollapsible) : null,
            leading: leadingTurns.length > 0
              ? leadingHasPinnedGuidance
                ? wakeLine
                : <>{leadingWork(state, false)}{wakeLine}</>
              : null,
            loader: renderWorkLoader(state)
          }) : undefined}
        />
      )
    })
    renderNodes.push(...renderItemSequence(renderableItems.slice(splitIndex)))
  } else {
    if (leadingTurns.length > 0) {
      renderNodes.push({
        key: `response-leading-${turn.id}`,
        kind: 'other',
        node: <ResponseLeadingTurns>{leadingWork({ open: true, expanded: true, mounted: true }, false)}{wakeLine}</ResponseLeadingTurns>
      })
    } else if (wakeLine) {
      renderNodes.push({ key: `task-wake-${turn.id}`, kind: 'tool', node: wakeLine })
    }
    renderNodes.push(...renderItemSequence(renderableItems))
    if (embedded && omitsWork) {
      renderNodes.push({
        key: `turn-work-${turn.id}`,
        kind: 'other',
        node: renderWorkLoader(embedded)
      })
    }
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

  if (!systemLabel && isEmptyCompletedTurn(turn, hasFileChanges)) return null

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--conversation-tool-assistant-gap)' }}>
      <ConversationNodeFlow nodes={renderNodes} defaultGap="var(--conversation-tool-assistant-gap)" />

      {turn.status === 'failed' && turn.error && !hasMatchingErrorItem && (
        <TurnFailureNotice
          message={turn.error}
          providerError={turn.providerError}
          retry={offersCapacityRetry && lastErrorItemId === undefined ? <CapacityRetryRow /> : undefined}
        />
      )}

      {turnCompletionContent && !footerAgentMessageId && turnCompletionContent}
      {turnCompleted && !completesResponse && !readOnly && !embedded && <TurnNextStep turnId={turn.id} />}

      {showsStatusSeat && !footerAgentMessageId && <TurnStatusSeat turn={turn} leadingTurns={leadingTurns} running={isRunning} />}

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

function ConversationNodeFlow({
  nodes,
  defaultGap
}: {
  nodes: ConversationRenderNode[]
  defaultGap: string
}): JSX.Element | null {
  if (nodes.length === 0) return null

  return (
    <div style={conversationFlowStyle}>
      {nodes.map((entry, index) => {
        const previous = nodes[index - 1]
        const marginTop =
          index > 0
            ? previous?.kind === 'tool' || entry.kind === 'tool'
              ? 'var(--conversation-tool-run-gap)'
              : defaultGap
            : undefined

        return (
          <div
            key={entry.key}
            data-testid="conversation-flow-item"
            data-kind={entry.kind}
            style={{
              ...(entry.kind === 'user' ? userFlowItemStyle : {}),
              ...(marginTop ? { marginTop } : {})
            }}
          >
            {entry.node}
          </div>
        )
      })}
    </div>
  )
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

function ImageGenerationEntry({ item }: { item: ConversationItem }): JSX.Element {
  const image = useGeneratedOutputImage(item)
  return <ToolEntryWithOutputs images={image ? [image] : []}><ImageGenerationStatus item={item} /></ToolEntryWithOutputs>
}

const conversationFlowStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 0
}

const userFlowItemStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column'
}

function renderAggregatedEntry(
  entry: Extract<AggregatedToolCall, { kind: 'single' | 'subagents' }>,
  threadId: string,
  turnId: string,
  turnRunning: boolean,
  shellRuntimeScope: ShellRuntimeScope
): ReactNode {
  if (entry.kind === 'single') {
    return getSubAgentChipDisplay(entry.item) != null ? (
      <SubAgentGroupChips
        key={entry.item.id}
        items={[entry.item]}
        threadId={threadId}
        turnId={turnId}
        turnRunning={turnRunning}
        shellRuntimeScope={shellRuntimeScope}
      />
    ) : (
      <ToolItemRow
        key={entry.item.id}
        item={entry.item}
        threadId={threadId}
        turnId={turnId}
        turnRunning={turnRunning}
        shellRuntimeScope={shellRuntimeScope}
      />
    )
  }
  return (
    <SubAgentGroupChips
      key={`tools-${entry.items[0].id}`}
      items={entry.items}
      threadId={threadId}
      turnId={turnId}
      turnRunning={turnRunning}
      shellRuntimeScope={shellRuntimeScope}
    />
  )
}

function ToolItemRow(props: ComponentProps<typeof ToolCallCard>): JSX.Element {
  return props.item.type === 'webSearch' ? <WebSearchItemRow item={props.item} /> : <ToolCallCard {...props} />
}

function ImageViewRow({ images }: { images: ToolOutputImageItem[] }): JSX.Element {
  const locale = useLocale()
  const [expanded, setExpanded] = useState(false)
  return (
    <ToolDisclosure
      expanded={expanded}
      onToggle={() => setExpanded((v) => !v)}
      icon={{ icon: ImageIcon }}
      title={images.length === 1
        ? translate(locale, 'toolCall.activity.viewedImages.one')
        : translate(locale, 'toolCall.activity.viewedImages.other', { count: images.length })}
    >
      <ToolOutputImageGallery images={images} />
    </ToolDisclosure>
  )
}

function ToolEntryWithOutputs({
  children,
  images
}: {
  children: ReactNode
  images: ToolOutputImageItem[]
}): JSX.Element {
  return (
    <div style={toolEntryWithOutputsStyle}>
      {children}
      {images.length > 0 ? <ToolOutputImageGallery images={images} /> : null}
    </div>
  )
}

const toolRunStackStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--conversation-tool-run-gap)'
}

const toolEntryWithOutputsStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '6px'
}

interface ToolActivityRowProps {
  items: ConversationItem[]
  active: boolean
  threadId: string
  turnId: string
  turnRunning: boolean
  shellRuntimeScope: ShellRuntimeScope
  renderReasoning: (item: ConversationItem) => ReactNode
}

function ToolActivityRow({
  items,
  active,
  threadId,
  turnId,
  turnRunning,
  shellRuntimeScope,
  renderReasoning
}: ToolActivityRowProps): JSX.Element {
  const locale = useLocale()
  const itemDiffs = useTranscriptItemDiffs()
  const [expanded, setExpanded] = useState(false)
  const revealNonce = useToolCallRevealTarget((target) =>
    target.threadId === threadId && items.some((item) => item.toolCallId === target.callId) ? target.nonce : null)
  useEffect(() => {
    if (revealNonce != null) setExpanded(true)
  }, [revealNonce])
  const tools = items.filter((item) => item.type !== 'reasoningContent')
  const liveTool = active ? tools.findLast((item) => isToolItemLive(item, { turnRunning })) : undefined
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
  const pluginIconUrl = useToolPluginIconUrl(heldIconItem)
  const iconKey = !heldIconItem || !icon
    ? 'none'
    : pluginIconUrl
      ? `plugin:${pluginIconUrl}`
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
      <div className="dc-tool-children">
        {items.map((item) => item.type === 'reasoningContent' ? renderReasoning(item) : (
          <ToolItemRow key={item.id} item={item} threadId={threadId} turnId={turnId} turnRunning={turnRunning} shellRuntimeScope={shellRuntimeScope} />
        ))}
      </div>
    </ToolDisclosure>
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
  const latest = useRef(header)
  latest.current = header

  useEffect(() => {
    if (sameRowHeader(latest.current, held)) return
    const show = (): void => {
      shownAt.current = Date.now()
      setHeld(latest.current)
    }
    const holdRemaining = shownAt.current + LABEL_HOLD_MS - Date.now()
    const settleGrace = held.working && !latest.current.working ? SETTLE_GRACE_MS : 0
    const wait = Math.max(holdRemaining, settleGrace)
    if (!hold || wait <= 0) {
      show()
      return
    }
    const timer = setTimeout(show, wait)
    return () => clearTimeout(timer)
  }, [header.label, header.icon?.icon, header.icon?.tone, header.icon?.motion, header.item?.id, header.working, held, hold])

  return hold ? held : header
}

function isToolRowItem(item: ConversationItem): boolean {
  return isToolLikeItemType(item.type) || item.type === 'webSearch'
}

function isToolRunItem(item: ConversationItem): boolean {
  return (isToolRowItem(item) || item.type === 'reasoningContent') && threadTaskCardKind(item) == null
}

function PinnedFlowItem({ node }: { node: ConversationRenderNode }): JSX.Element {
  return (
    <div
      data-testid="conversation-flow-item"
      data-kind={node.kind}
      style={{
        ...(node.kind === 'user' ? userFlowItemStyle : {}),
        marginTop: node.kind === 'tool'
          ? 'var(--conversation-tool-run-gap)'
          : 'var(--conversation-tool-assistant-gap)'
      }}
    >
      {node.node}
    </div>
  )
}

function renderFoldableTimeline({
  state,
  timeline,
  unfoldedLeading = null,
  leading = null,
  loader = null
}: {
  state: TurnActivityDisclosureState
  timeline: ActivityTimelineEntry<ConversationRenderNode>[]
  unfoldedLeading?: ReactNode
  leading?: ReactNode
  loader?: ReactNode
}): ReactNode {
  const parts: ReactNode[] = []

  let startIndex = 0
  let loaderPlaced = false

  if (leading) {
    if (timeline[0]?.kind === 'fold') {
      const firstFold = timeline[0]
      const attachLoader = timeline.length === 1 && loader != null
      parts.push(
        <TurnActivityFold key={firstFold.key} open={state.open} mounted={state.mounted}>
          <ResponseLeadingTurns>
            {leading}
            <ConversationNodeFlow nodes={firstFold.nodes} defaultGap="var(--conversation-tool-assistant-gap)" />
            {attachLoader ? loader : null}
          </ResponseLeadingTurns>
        </TurnActivityFold>
      )
      startIndex = 1
      loaderPlaced = attachLoader
    } else {
      const attachLoader = timeline.length === 0 && loader != null
      parts.push(
        <TurnActivityFold key="fold-leading" open={state.open} mounted={state.mounted}>
          <ResponseLeadingTurns>
            {leading}
            {attachLoader ? loader : null}
          </ResponseLeadingTurns>
        </TurnActivityFold>
      )
      loaderPlaced = attachLoader
    }
  }

  for (let index = startIndex; index < timeline.length; index++) {
    const entry = timeline[index]
    if (entry.kind === 'pinned') {
      parts.push(<PinnedFlowItem key={entry.node.key} node={entry.node} />)
    } else {
      const attachLoader = index === timeline.length - 1 && loader != null && !loaderPlaced
      parts.push(
        <TurnActivityFold key={entry.key} open={state.open} mounted={state.mounted}>
          <ConversationNodeFlow nodes={entry.nodes} defaultGap="var(--conversation-tool-assistant-gap)" />
          {attachLoader ? loader : null}
        </TurnActivityFold>
      )
      if (attachLoader) loaderPlaced = true
    }
  }

  if (loader && !loaderPlaced) {
    parts.push(
      <TurnActivityFold key="fold-loader" open={state.open} mounted={state.mounted}>
        {loader}
      </TurnActivityFold>
    )
  }

  return unfoldedLeading ? <>{unfoldedLeading}{parts}</> : parts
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
