import type { ConversationItem, ConversationTurn } from '../types/conversation'
import { isThreadActionToolItem } from './threadToolDisplay'
import { isVisibleUserMessage } from './visibleUserMessage'

export type ChatGroupPart =
  | { kind: 'message'; key: string; item: ConversationItem; turnId: string; paragraphs: string[] }
  | { kind: 'cards'; key: string; turnId: string }

export type ChatEntry =
  | { kind: 'gap'; key: string; gapId: number }
  | { kind: 'time'; key: string; at: string }
  | { kind: 'person'; key: string; item: ConversationItem }
  | { kind: 'group'; key: string; parts: ChatGroupPart[] }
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

/** Splits a message into its paragraphs, keeping fenced code blocks whole. */
export function chatParagraphs(text: string): string[] {
  const blocks: string[] = []
  let current: string[] = []
  let fenced = false
  for (const line of text.split('\n')) {
    if (line.trimStart().startsWith('```')) fenced = !fenced
    if (!fenced && !line.trim()) {
      if (current.length > 0) blocks.push(current.join('\n'))
      current = []
      continue
    }
    current.push(line)
  }
  if (current.length > 0) blocks.push(current.join('\n'))
  return blocks
}

/** Flattens turns into a messenger sequence of the person's messages, grouped replies, chat cards, and time lines. */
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

  for (const turn of turns) {
    const gapId = gapIdBeforeTurn.get(turn.id)
    if (gapId !== undefined) {
      entries.push({ kind: 'gap', key: `gap-${gapId}`, gapId })
      previous = null
      group = null
    }
    if (hiddenTurnIds.has(turn.id)) continue
    for (const item of turn.items) {
      const at = item.createdAt ?? turn.startedAt
      if (isVisibleUserMessage(item)) {
        stamp('person', at)
        entries.push({ kind: 'person', key: item.id, item })
        group = null
      } else if (isChatMessage(item)) {
        stamp('reply', at)
        const ms = Date.parse(at)
        groupFor(item.id, ms).parts.push({ kind: 'message', key: item.id, item, turnId: turn.id, paragraphs: chatParagraphs(item.text ?? '') })
        groupMs = ms
      }
    }
    if (turn.items.some(isThreadActionToolItem)) {
      groupFor(`cards-${turn.id}`, Date.parse(turn.completedAt ?? turn.startedAt))
        .parts.push({ kind: 'cards', key: `cards-${turn.id}`, turnId: turn.id })
    }
    if (turn.status === 'failed' && turn.error) {
      entries.push({ kind: 'failure', key: `failure-${turn.id}`, turn })
      group = null
    }
  }
  return entries
}
