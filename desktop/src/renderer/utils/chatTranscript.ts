import type { ConversationItem, ConversationTurn } from '../types/conversation'
import { isThreadActionToolItem, parseThreadToolAction, turnNextStep } from './threadToolDisplay'
import { isVisibleUserMessage } from './visibleUserMessage'

export type ChatGroupPart =
  | { kind: 'message'; key: string; item: ConversationItem; turnId: string }
  | { kind: 'cards'; key: string; turnId: string }
  | { kind: 'nextStep'; key: string; turnId: string }

/** What woke a turn when it was not the person: a followed chat's report, a check-in, or a scheduled task. */
export type ChatOrigin =
  | { kind: 'chat'; threadId: string; label?: string; waiting?: true }
  | { kind: 'checkIn' }
  | { kind: 'automation'; automationId?: string; label?: string }

export type ChatEntry =
  | { kind: 'gap'; key: string; gapId: number }
  | { kind: 'time'; key: string; at: string }
  | { kind: 'person'; key: string; item: ConversationItem }
  | { kind: 'group'; key: string; origin?: ChatOrigin; parts: ChatGroupPart[] }
  | { kind: 'failure'; key: string; turn: ConversationTurn }

const GROUP_MS = 5 * 60_000
const REPLY_TIME_GAP_MS = 10 * 60_000
const PERSON_TIME_GAP_MS = 60 * 60_000

function isChatMessage(item: ConversationItem): boolean {
  return item.type === 'agentMessage'
    && item.status === 'completed'
    && Boolean(item.text?.trim())
    && !item.questions?.length
    && (item.deliveryMode === 'async' || item.phase !== 'commentary')
}

function turnOrigin(turn: ConversationTurn, opensThread: boolean): ChatOrigin | undefined {
  for (const item of turn.items) {
    if (item.type !== 'userMessage' || item.deliveryMode === 'guidance') continue
    if (item.triggerKind === 'thread' && item.triggerStatus && item.triggerRefId) {
      return { kind: 'chat', threadId: item.triggerRefId, label: item.triggerLabel, ...(item.triggerStatus === 'waitingForInput' && { waiting: true as const }) }
    }
    if (item.triggerKind === 'kickoff') return opensThread ? undefined : { kind: 'checkIn' }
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

/** Flattens turns into a messenger sequence of the person's messages, grouped replies, chat cards, next-step questions, and time lines. */
export function buildChatEntries(
  turns: readonly ConversationTurn[],
  hiddenTurnIds: ReadonlySet<string>,
  gapIdBeforeTurn: ReadonlyMap<string, number>,
  nowMs: number
): ChatEntry[] {
  const entries: ChatEntry[] = []
  let previous: { role: 'person' | 'reply'; ms: number } | null = null
  let spokeYet = false
  let group: Extract<ChatEntry, { kind: 'group' }> | null = null
  let groupMs = 0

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
    // The introduction's greeting opens the thread from a kickoff, but nothing woke it.
    let origin = turnOrigin(turn, index === 0 && gapId === undefined)
    for (const item of turn.items) {
      const at = item.createdAt ?? turn.startedAt
      if (origin?.kind === 'automation' && item.type === 'userMessage' && item.triggerKind === 'automation') continue
      if (isVisibleUserMessage(item)) {
        stamp('person', at)
        entries.push({ kind: 'person', key: item.id, item })
        group = null
      } else if (isChatMessage(item)) {
        stamp('reply', at)
        const ms = Date.parse(at)
        if (origin) group = null
        const target = groupFor(item.id, ms)
        if (origin) target.origin = origin
        origin = undefined
        target.parts.push({ kind: 'message', key: item.id, item, turnId: turn.id })
        groupMs = ms
      }
    }
    if (turn.items.some((item) => isThreadActionToolItem(item) && parseThreadToolAction(item))) {
      groupFor(`cards-${turn.id}`, Date.parse(turn.completedAt ?? turn.startedAt))
        .parts.push({ kind: 'cards', key: `cards-${turn.id}`, turnId: turn.id })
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
