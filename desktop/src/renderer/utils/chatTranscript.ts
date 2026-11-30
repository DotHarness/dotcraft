import type { ConversationItem, ConversationTurn } from '../types/conversation'
import { isThreadActionToolItem } from './threadToolDisplay'
import { isVisibleUserMessage } from './visibleUserMessage'

export type ChatGroupPart =
  | { kind: 'bubble'; key: string; text: string; turnId: string; itemId: string }
  | { kind: 'cards'; key: string; turnId: string }

export type ChatEntry =
  | { kind: 'gap'; key: string; gapId: number }
  | { kind: 'time'; key: string; at: string }
  | { kind: 'person'; key: string; item: ConversationItem }
  | { kind: 'group'; key: string; parts: ChatGroupPart[] }
  | { kind: 'failure'; key: string; turn: ConversationTurn }

const GROUP_MS = 5 * 60_000
const TIME_GAP_MS = 15 * 60_000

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

/** Flattens turns into a messenger sequence: the person's messages, grouped reply bubbles, chat cards and time lines. */
export function buildChatEntries(
  turns: readonly ConversationTurn[],
  hiddenTurnIds: ReadonlySet<string>,
  gapIdBeforeTurn: ReadonlyMap<string, number>
): ChatEntry[] {
  const entries: ChatEntry[] = []
  let lastMs: number | null = null
  let group: Extract<ChatEntry, { kind: 'group' }> | null = null
  let groupMs = 0

  const stamp = (at: string): void => {
    const ms = Date.parse(at)
    if (!Number.isFinite(ms)) return
    if (lastMs === null || ms - lastMs >= TIME_GAP_MS) {
      entries.push({ kind: 'time', key: `time-${at}`, at })
      group = null
    }
    lastMs = ms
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
      group = null
    }
    if (hiddenTurnIds.has(turn.id)) continue
    for (const item of turn.items) {
      const at = item.createdAt ?? turn.startedAt
      if (isVisibleUserMessage(item)) {
        stamp(at)
        entries.push({ kind: 'person', key: item.id, item })
        group = null
      } else if (isChatMessage(item)) {
        stamp(at)
        const ms = Date.parse(at)
        const target = groupFor(item.id, ms)
        for (const [index, text] of chatParagraphs(item.text ?? '').entries()) {
          target.parts.push({ kind: 'bubble', key: `${item.id}:${index}`, text, turnId: turn.id, itemId: item.id })
        }
        groupMs = ms
      }
    }
    if (turn.items.some(isThreadActionToolItem)) {
      const target = groupFor(`cards-${turn.id}`, Date.parse(turn.completedAt ?? turn.startedAt))
      target.parts.push({ kind: 'cards', key: `cards-${turn.id}`, turnId: turn.id })
    }
    if (turn.status === 'failed' && turn.error) {
      entries.push({ kind: 'failure', key: `failure-${turn.id}`, turn })
      group = null
    }
  }
  return entries
}
