import { clipText, firstSentence, flattenLine } from '../../../shared/activityLine'
import { translate, type AppLocale } from '../../../shared/locales'
import type { PetDecision, PetLineTone, PetStatus, PetStatusInfo } from '../../../shared/desktopPet'
import type { OwnedChannelMessage } from '../../../shared/ownedThreads'
import { isToolLikeItemType, type ConversationTurn, type ItemType } from '../../types/conversation'
import type { PendingApproval, PendingUserInputRequest } from '../../stores/conversationStore'
import { turnPatchTotals } from '../../stores/turnDiffs'
import type { TurnDiff } from '../../types/turnDiff'
import { approvalOptions } from '../../utils/approvalOptions'
import { approvalQuestionKey, approvalRequestKey } from '../../utils/approvalRequest'
import { formatCollapsedToolLabel } from '../../utils/toolCallDisplay'
import { getStreamingToolDisplay } from '../../utils/streamingToolDisplay'
import { isCodeModeExecItem } from '../../utils/codeModeExec'
import { isToolItemLive } from '../../utils/toolCallAggregation'
import { isEmptyCompletedTurn } from '../../utils/turnPresentation'
import { extractChannelReplyText, isChannelReplyToolCall } from '../../utils/chatTranscript'
import { stripWebCitations } from '../../utils/webCitations'

export const PET_LINE_MAX = 60
export const PET_TITLE_MAX = 48
export const PET_DECISION_OPTION_MAX = 6

export function petDecisionOf(approval: PendingApproval, locale: AppLocale): PetDecision {
  const options = approvalOptions(approval, (key, vars) => translate(locale, key, vars))
  return {
    id: approvalRequestKey(approval),
    question: clipText(approval.question ?? translate(locale, approvalQuestionKey(approval.approvalType), { app: approval.targetLabel ?? approval.target }), 120),
    operation: clipText(approval.operation, 160),
    target: clipText(approval.target, 160),
    reason: clipText(approval.reason, 240),
    options: options.slice(0, PET_DECISION_OPTION_MAX).map((option) => ({ value: option.value, label: clipText(option.label, 80) })),
    declineValue: approval.declineValue ?? 'decline'
  }
}

export interface PetActivityInput {
  locale: AppLocale
  threadId: string | null
  threadTitle: string
  turns: ConversationTurn[]
  turnStatus: 'idle' | 'running' | 'waitingApproval' | 'waitingInput'
  activeTurnId: string | null
  interruptingTurnId: string | null
  /** Turn-bound approval first, then a turn-less one (browser use, UI tools). */
  approval: PendingApproval | null
  pendingUserInput: PendingUserInputRequest | null
  streamingMessage: string
  streamingReasoning: string
  turnDiffs: ReadonlyMap<string, TurnDiff>
  /** Last finished turn the person has already looked at; a newer one reads as Ready. */
  readTurnId: string | null
  channelMessages?: readonly OwnedChannelMessage[]
}

export function flattenPetLine(source: string, max = PET_LINE_MAX): string {
  return flattenLine(source, max)
}

function newest(turn: ConversationTurn, type: ItemType, field: 'text' | 'reasoning'): string {
  for (let index = turn.items.length - 1; index >= 0; index -= 1) {
    const item = turn.items[index]
    const value = item.type === type ? item[field] : undefined
    if (value && value.trim()) return value
  }
  return ''
}

function liveToolLine(turn: ConversationTurn, locale: AppLocale): string {
  const live = turn.items.filter((item) =>
    isToolLikeItemType(item.type) && !isCodeModeExecItem(item) && isToolItemLive(item, { turnRunning: true }))
  const item = live[live.length - 1]
  if (!item) return ''
  const preview = item.argumentsPreview || (item.arguments ? JSON.stringify(item.arguments) : '')
  const label = getStreamingToolDisplay(item, preview, locale).label
  return live.length > 1 ? `${label} ${translate(locale, 'desktopPet.status.more', { count: live.length - 1 })}` : label
}

function latestChannelReply(turn: ConversationTurn, channelMessages: readonly OwnedChannelMessage[]): string {
  for (let index = channelMessages.length - 1; index >= 0; index -= 1) {
    const message = channelMessages[index]
    if (message.turnId === turn.id && message.text.trim()) return message.text
  }
  for (let index = turn.items.length - 1; index >= 0; index -= 1) {
    const item = turn.items[index]
    if (!isChannelReplyToolCall(item)) continue
    if (item.status === 'completed' && (item.success === false || Boolean(item.errorCode || item.errorMessage))) continue
    const text = extractChannelReplyText(item)
    if (text.trim()) return text
  }
  return ''
}

function runningLine(input: PetActivityInput, turn: ConversationTurn): string {
  const { locale } = input
  if (input.channelMessages) {
    for (let index = turn.items.length - 1; index >= 0; index -= 1) {
      const item = turn.items[index]
      if (!isChannelReplyToolCall(item)) continue
      const text = stripWebCitations(extractChannelReplyText(item), true)
      if (text.trim()) return firstSentence(text, PET_LINE_MAX)
    }
    if (input.streamingReasoning.trim()) return firstSentence(input.streamingReasoning, PET_LINE_MAX)
    return translate(locale, 'desktopPet.status.thinking')
  }
  const live = liveToolLine(turn, locale)
  if (live) return flattenPetLine(live)
  const streamingMessage = stripWebCitations(input.streamingMessage, true)
  if (streamingMessage.trim()) return firstSentence(streamingMessage, PET_LINE_MAX)
  if (input.streamingReasoning.trim()) return firstSentence(input.streamingReasoning, PET_LINE_MAX)
  for (let index = turn.items.length - 1; index >= 0; index -= 1) {
    const item = turn.items[index]
    if (isToolLikeItemType(item.type) && !isCodeModeExecItem(item)) return flattenPetLine(formatCollapsedToolLabel(item, item.arguments, locale))
    if (item.type === 'reasoningContent' && item.reasoning?.trim()) return firstSentence(item.reasoning, PET_LINE_MAX)
    if (item.type === 'agentMessage' && item.text?.trim()) return firstSentence(stripWebCitations(item.text), PET_LINE_MAX)
  }
  return translate(locale, 'desktopPet.status.thinking')
}

function resolveLine(
  input: PetActivityInput,
  status: PetStatus,
  turn: ConversationTurn | undefined,
  decision: PendingApproval | null
): { line: string; lineTone: PetLineTone } {
  const { locale } = input
  if (decision) {
    const detail = decision.reason.trim() || `${decision.operation} ${decision.target}`.trim() || decision.question?.trim() || ''
    return { line: flattenPetLine(detail) || translate(locale, 'desktopPet.status.needsApproval'), lineTone: 'warning' }
  }
  if (input.turnStatus === 'waitingInput') {
    const question = input.pendingUserInput?.questions[0]?.question ?? ''
    return { line: flattenPetLine(question) || translate(locale, 'desktopPet.status.needsInput'), lineTone: 'warning' }
  }
  if (status === 'waiting') return { line: translate(locale, 'desktopPet.status.needsApproval'), lineTone: 'warning' }
  if (status === 'failed') {
    const error = turn?.error?.trim() || (turn ? newest(turn, 'error', 'text') : '')
    return { line: flattenPetLine(error) || translate(locale, 'desktopPet.status.failedFallback'), lineTone: 'danger' }
  }
  if (status === 'running') {
    return { line: turn ? runningLine(input, turn) : translate(locale, 'desktopPet.status.thinking'), lineTone: 'neutral' }
  }
  if (turn?.status === 'cancelled') return { line: translate(locale, 'desktopPet.status.stopped'), lineTone: 'neutral' }
  if (turn?.status === 'completed') {
    const raw = input.channelMessages
      ? latestChannelReply(turn, input.channelMessages)
      : newest(turn, 'agentMessage', 'text')
    const summary = firstSentence(stripWebCitations(raw), PET_LINE_MAX)
    return status === 'review'
      ? { line: summary || translate(locale, 'desktopPet.status.review'), lineTone: 'success' }
      : { line: summary, lineTone: 'neutral' }
  }
  return { line: '', lineTone: 'neutral' }
}

export function derivePetActivity(input: PetActivityInput): PetStatusInfo {
  const title = clipText(input.threadTitle, PET_TITLE_MAX)
  if (!input.threadId) return { status: 'idle', title, line: '', lineTone: 'neutral', turnId: '', canStop: false }
  const { turnStatus } = input
  const turn = input.turns[input.turns.length - 1]
  const isSilentCompleted = (candidate: ConversationTurn): boolean => input.channelMessages
    ? candidate.status === 'completed' && !candidate.error && !latestChannelReply(candidate, input.channelMessages)
    : isEmptyCompletedTurn(candidate, (input.turnDiffs.get(candidate.id)?.files.length ?? 0) > 0)
  const emptyCompletion = turn != null && isSilentCompleted(turn)
  const displayTurn = emptyCompletion
    ? input.turns.findLast((candidate) => !isSilentCompleted(candidate))
    : turn
  const decision = input.approval && input.approval.locallySubmittedDecision == null ? input.approval : null
  const running = turnStatus === 'running'
  const status: PetStatus = decision || turnStatus === 'waitingApproval' || turnStatus === 'waitingInput'
    ? 'waiting'
    : turn?.status === 'failed'
      ? 'failed'
      : turnStatus === 'idle' && turn?.status === 'completed' && !emptyCompletion && turn.id !== input.readTurnId
        ? 'review'
        : running ? 'running' : 'idle'
  const turnId = input.activeTurnId ?? turn?.id ?? ''
  const stopping = running && !!input.activeTurnId && input.interruptingTurnId === input.activeTurnId
  const canStop = running && !!input.activeTurnId && !input.activeTurnId.startsWith('local-turn-') && !stopping
  const info: PetStatusInfo = { status, title, ...resolveLine(input, status, displayTurn, decision), turnId, canStop }
  if (stopping) info.stopping = true
  if (decision) info.decision = petDecisionOf(decision, input.locale)

  const patch = turnPatchTotals(input.turnDiffs.get(turnId)?.files ?? [])
  if (patch.files > 0) info.patch = patch
  return info
}
