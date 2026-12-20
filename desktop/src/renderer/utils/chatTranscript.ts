import {
  OWNED_CHANNEL_MCP_SERVER,
  OWNED_CHANNEL_REPLY_TOOL,
  type ConductorSpaceChanges,
  type OwnedChannelMessage
} from '../../shared/ownedThreads'
import type { ConversationItem, ConversationTurn } from '../types/conversation'
import { parseSpaceChange } from './spaceChange'
import { isThreadActionToolItem, parseThreadToolAction, threadTaskCardKind, turnNextStep } from './threadToolDisplay'
import { extractPartialJsonStringValue } from './toolCallDisplay'
import { parsePullRequestEvent } from '../../shared/pullRequestEvent'
import { isTranscriptUserMessage } from './visibleUserMessage'

export interface ChatReplyMessage {
  id: string
  text: string
  createdAt: string
  streaming?: boolean
}

export type ChatGroupPart =
  | { kind: 'message'; key: string; message: ChatReplyMessage; turn: ConversationTurn }
  | { kind: 'cards'; key: string; turnId: string }
  | { kind: 'suggestions'; key: string; callIds: string[] }
  | { kind: 'nextStep'; key: string; turnId: string }

export type ChatOrigin =
  | { kind: 'chat'; threadId: string; label?: string; waiting?: true }
  | { kind: 'checkIn' }
  | { kind: 'automation'; automationId?: string; label?: string }

export type ChatEntry =
  | { kind: 'gap'; key: string; gapId: number }
  | { kind: 'time'; key: string; at: string }
  | { kind: 'person'; key: string; item: ConversationItem }
  | { kind: 'group'; key: string; origin?: ChatOrigin; parts: ChatGroupPart[] }
  | { kind: 'spaceChange'; key: string; changes: ConductorSpaceChanges }
  | { kind: 'failure'; key: string; turn: ConversationTurn }

const GROUP_MS = 5 * 60_000
const REPLY_TIME_GAP_MS = 10 * 60_000
const PERSON_TIME_GAP_MS = 60 * 60_000

export function isChannelReplyToolCall(item: ConversationItem): boolean {
  return item.type === 'mcpToolCall'
    && item.mcpServer === OWNED_CHANNEL_MCP_SERVER
    && (item.toolName === OWNED_CHANNEL_REPLY_TOOL || item.functionName === OWNED_CHANNEL_REPLY_TOOL)
}

export function extractChannelReplyText(item: ConversationItem): string {
  if (typeof item.arguments?.text === 'string') return item.arguments.text
  if (item.argumentsPreview) return extractPartialJsonStringValue(item.argumentsPreview, 'text') ?? ''
  return ''
}

function proposedTask(item: ConversationItem): boolean {
  return threadTaskCardKind(item) === 'proposal' && (item.structuredResult as { task?: unknown } | undefined)?.task !== undefined
}

function isFailedToolCall(item: ConversationItem): boolean {
  return item.status === 'completed' && (item.success === false || Boolean(item.errorCode || item.errorMessage))
}

function turnOrigin(turn: ConversationTurn, opensThread: boolean): ChatOrigin | undefined {
  for (const item of turn.items) {
    if (item.type !== 'userMessage' || item.deliveryMode === 'guidance') continue
    if (item.triggerKind === 'thread' && item.triggerStatus && item.triggerRefId) {
      return { kind: 'chat', threadId: item.triggerRefId, label: item.triggerLabel, ...(item.triggerStatus === 'waitingForInput' && { waiting: true as const }) }
    }
    if (item.triggerKind === 'kickoff') return opensThread || parsePullRequestEvent(item.text) ? undefined : { kind: 'checkIn' }
    if (item.triggerKind === 'automation') return { kind: 'automation', automationId: item.triggerRefId, label: item.triggerLabel }
    return undefined
  }
  return undefined
}

export function onlyStartedChatTurn(turns: readonly ConversationTurn[]): ConversationTurn | null {
  let first: { turn: ConversationTurn; chatId: string } | null = null
  for (const turn of turns) {
    for (const item of turn.items) {
      const action = isThreadActionToolItem(item) ? parseThreadToolAction(item) : null
      if (action?.kind !== 'created') continue
      if (first && first.chatId !== action.threadId) return null
      first ??= { turn, chatId: action.threadId }
    }
  }
  return first?.turn ?? null
}

export function buildChatEntries(
  turns: readonly ConversationTurn[],
  hiddenTurnIds: ReadonlySet<string>,
  gapIdBeforeTurn: ReadonlyMap<string, number>,
  nowMs: number,
  channelMessages: readonly OwnedChannelMessage[] = []
): ChatEntry[] {
  const entries: ChatEntry[] = []
  let previous: { role: 'person' | 'reply'; ms: number } | null = null
  let spokeYet = false
  let group: Extract<ChatEntry, { kind: 'group' }> | null = null
  let groupMs = 0

  const messagesByTurn = new Map<string, OwnedChannelMessage[]>()
  for (const message of channelMessages) {
    if (!message.turnId) continue
    const list = messagesByTurn.get(message.turnId)
    if (list) list.push(message)
    else messagesByTurn.set(message.turnId, [message])
  }

  const stamp = (role: 'person' | 'reply', at: string): void => {
    const ms = Date.parse(at)
    if (!Number.isFinite(ms)) return
    const shows = role === 'person'
      ? (!spokeYet && nowMs - ms > PERSON_TIME_GAP_MS) || (previous?.role === 'reply' && ms - previous.ms > PERSON_TIME_GAP_MS)
      : previous?.role === 'reply' && ms - previous.ms > REPLY_TIME_GAP_MS
    if (shows) {
      entries.push({ kind: 'time', key: `time-${at}`, at })
      group = null
    }
    if (role === 'person') spokeYet = true
    previous = { role, ms }
  }
  const groupFor = (key: string, ms: number): Extract<ChatEntry, { kind: 'group' }> => {
    if (group && Number.isFinite(ms) && ms - groupMs <= GROUP_MS) return group
    const next: Extract<ChatEntry, { kind: 'group' }> = { kind: 'group', key, parts: [] }
    entries.push(next)
    group = next
    return next
  }

  turns.forEach((turn, index) => {
    const gapId = gapIdBeforeTurn.get(turn.id)
    if (gapId !== undefined) {
      entries.push({ kind: 'gap', key: `gap-${gapId}`, gapId })
      previous = null
      group = null
    }
    if (hiddenTurnIds.has(turn.id)) return
    let origin = turnOrigin(turn, index === 0 && gapId === undefined)
    const persisted = messagesByTurn.get(turn.id) ?? []
    const persistedByCallId = new Map<string, OwnedChannelMessage>()
    for (const message of persisted) {
      if (message.callId) persistedByCallId.set(message.callId, message)
    }
    const emittedMessageIds = new Set<string>()
    let delivered = false
    let replyBeforeNotice: typeof group = null

    const emitReply = (key: string, message: ChatReplyMessage): void => {
      if (!message.streaming) delivered = true
      replyBeforeNotice = null
      stamp('reply', message.createdAt)
      const ms = Date.parse(message.createdAt)
      if (origin) group = null
      const target = groupFor(key, ms)
      if (origin) target.origin = origin
      origin = undefined
      target.parts.push({ kind: 'message', key, message, turn })
      groupMs = ms
    }

    for (const item of turn.items) {
      const at = item.createdAt ?? turn.startedAt
      if (origin?.kind === 'automation' && item.type === 'userMessage' && item.triggerKind === 'automation') continue
      if (isTranscriptUserMessage(item)) {
        stamp('person', at)
        entries.push({ kind: 'person', key: `person-${turn.id}-${item.id}`, item })
        group = null
      } else if (isChannelReplyToolCall(item)) {
        const stored = item.toolCallId ? persistedByCallId.get(item.toolCallId) : undefined
        if (stored) {
          if (!emittedMessageIds.has(stored.id)) {
            emittedMessageIds.add(stored.id)
            emitReply(stored.callId ?? stored.id, {
              id: stored.id,
              text: stored.text,
              createdAt: stored.createdAt
            })
          }
          continue
        }
        if (isFailedToolCall(item)) continue
        const text = extractChannelReplyText(item)
        if (!text.trim()) continue
        emitReply(item.toolCallId ?? item.id, {
          id: item.toolCallId ?? item.id,
          text,
          createdAt: at,
          streaming: item.status !== 'completed'
        })
      } else {
        const changes = parseSpaceChange(item)
        if (!changes) continue
        if (delivered) replyBeforeNotice ??= group
        entries.push({ kind: 'spaceChange', key: item.id, changes })
        group = null
      }
    }

    for (const stored of persisted) {
      if (emittedMessageIds.has(stored.id)) continue
      emittedMessageIds.add(stored.id)
      emitReply(stored.callId ?? stored.id, {
        id: stored.id,
        text: stored.text,
        createdAt: stored.createdAt
      })
    }

    const settled = turn.status === 'completed' || turn.status === 'failed' || turn.status === 'cancelled'
    const handoffReady = settled || delivered
    const addCards = (part: ChatGroupPart): void => {
      const target = replyBeforeNotice ?? groupFor(part.key, Date.parse(turn.completedAt ?? turn.startedAt))
      target.parts.push(part)
    }
    if (handoffReady && turn.items.some((item) => isThreadActionToolItem(item) && parseThreadToolAction(item))) {
      addCards({ kind: 'cards', key: `cards-${turn.id}`, turnId: turn.id })
    }
    const proposalCallIds = handoffReady ? turn.items.flatMap((item) => proposedTask(item) && item.toolCallId ? [item.toolCallId] : []) : []
    if (proposalCallIds.length > 0) {
      addCards({ kind: 'suggestions', key: `suggestions-${turn.id}`, callIds: proposalCallIds })
    }
    if (index === turns.length - 1 && turn.status === 'completed' && turnNextStep(turn.items)) {
      groupFor(`next-step-${turn.id}`, Date.parse(turn.completedAt ?? turn.startedAt))
        .parts.push({ kind: 'nextStep', key: `next-step-${turn.id}`, turnId: turn.id })
    }
    if (turn.status === 'failed' && turn.error) {
      entries.push({ kind: 'failure', key: `failure-${turn.id}`, turn })
      group = null
    }
  })
  return entries
}
