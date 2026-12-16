import { readAppServerErrorFields } from '../../shared/appServerError'
import { parsePullRequestEvent } from '../../shared/pullRequestEvent'
import { WRAP_UP_TOOL } from '../../shared/wrapUp'
import { turnWrapUp, type LinkedTurnItem } from '../threadTasks/linkedChatReports'
import { personTookPart } from '../threadTasks/turnOrigins'
import type { PullWatch } from './pullWatchStore'

const TURN_PAGE_SIZE = 20
const MAX_TURN_PAGES = 5

export interface PullWatchConnection {
  projectId: string
  request<T = unknown>(method: string, params?: unknown): Promise<T>
}

interface ChatTurn {
  id: string
  status: string
  turnTrigger?: string | null
  parentThreadId?: string | null
  items?: Array<LinkedTurnItem & { payload?: { text?: string; triggerKind?: string | null } }>
}

interface QueuedInputWire {
  id?: string | null
  displayText?: string | null
  triggerKind?: string | null
}

interface ThreadWire {
  status?: string
  displayName?: string | null
  attachedToThreadId?: string | null
  source?: { kind?: string } | null
  configuration?: { mode?: string } | null
  queuedInputs?: QueuedInputWire[]
  runtime?: {
    activeTurnId?: string | null
    running?: boolean
    busy?: boolean
    hasBackgroundWork?: boolean
    waitingOnApproval?: boolean
    waitingOnInput?: boolean
    waitingOnPlanConfirmation?: boolean
  } | null
}

export interface ChatTurnOutcome {
  id: string
  ended: boolean
  failed: boolean
  byPerson: boolean
  blockingQuestion: boolean
}

export interface ChatState {
  title: string
  idle: boolean
  free: boolean
  eventQueued: boolean
  eventTurn?: ChatTurnOutcome
  personTookPart: boolean
  latest?: ChatTurnOutcome
  endedTurnId?: string
}

export type ChatRead = { status: 'read'; chat: ChatState } | { status: 'gone' } | { status: 'unsupported' }

export async function readWatchingChat(
  connection: PullWatchConnection,
  watch: Pick<PullWatch, 'chat' | 'url' | 'seenTurnId' | 'event'>
): Promise<ChatRead> {
  const { threadId } = watch.chat
  let thread: ThreadWire | undefined
  try {
    thread = (await connection.request<{ thread?: ThreadWire }>('thread/read', { threadId })).thread
  } catch (error) {
    if (isThreadNotFound(error)) return { status: 'gone' }
    throw error
  }
  if (!thread || thread.status === 'archived') return { status: 'gone' }
  if (thread.attachedToThreadId || (thread.source?.kind && thread.source.kind !== 'user')) return { status: 'unsupported' }

  const { latest, fresh } = await readTurns(connection, threadId, watch.seenTurnId)
  const runtime = thread.runtime ?? {}
  const queued = thread.queuedInputs ?? []
  const idle = !(runtime.activeTurnId || runtime.running || runtime.busy || runtime.hasBackgroundWork ||
    runtime.waitingOnApproval || runtime.waitingOnInput || runtime.waitingOnPlanConfirmation)

  const matchesQueuedEvent = (input: QueuedInputWire): boolean => {
    if (watch.event?.queuedInputId && input.id === watch.event.queuedInputId) return true
    if (input.triggerKind !== 'kickoff') return false
    const parsed = parsePullRequestEvent(input.displayText)
    return parsed !== null && parsed.url === watch.url
  }

  const matchesEventTurn = (turn: ChatTurn): boolean => {
    if (watch.event?.turnId && turn.id === watch.event.turnId) return true
    return (turn.items ?? []).some(item => {
      if (item.type !== 'userMessage' || item.payload?.triggerKind !== 'kickoff') return false
      const parsed = parsePullRequestEvent(item.payload.text)
      if (!parsed || parsed.url !== watch.url) return false
      return !watch.event?.id || parsed.id === watch.event.id
    })
  }

  const matchedTurn = fresh.find(matchesEventTurn)
    ?? (watch.event?.turnId && latest?.id === watch.event.turnId ? latest : undefined)

  return {
    status: 'read',
    chat: {
      title: thread.displayName?.trim() || watch.chat.title,
      idle,
      free: idle && thread.configuration?.mode !== 'plan' && queued.every(input => Boolean(input.triggerKind?.trim())),
      eventQueued: queued.some(matchesQueuedEvent),
      ...(matchedTurn ? { eventTurn: toOutcome(matchedTurn) } : {}),
      personTookPart: fresh.some(personTookPart),
      ...(latest ? { latest: toOutcome(latest) } : {}),
      endedTurnId: (latest && hasEnded(latest) ? latest : fresh.find(hasEnded))?.id ?? watch.seenTurnId
    }
  }
}

function toOutcome(turn: ChatTurn): ChatTurnOutcome {
  return {
    id: turn.id,
    ended: hasEnded(turn),
    failed: turn.status === 'failed' || turn.status === 'cancelled',
    byPerson: personTookPart(turn),
    blockingQuestion: turn.status === 'completed' && turnWrapUp(turn.items)?.question?.blocked === true
  }
}

async function readTurns(
  connection: PullWatchConnection,
  threadId: string,
  seenTurnId: string | undefined
): Promise<{ latest?: ChatTurn; fresh: ChatTurn[] }> {
  const fresh: ChatTurn[] = []
  let latest: ChatTurn | undefined
  let cursor: string | undefined
  for (let page = 0; page < MAX_TURN_PAGES; page += 1) {
    const { data, nextCursor } = await connection.request<{ data: ChatTurn[]; nextCursor?: string | null }>('thread/turns/list', {
      threadId,
      itemsView: 'summary',
      summaryTools: [WRAP_UP_TOOL],
      sortDirection: 'descending',
      limit: TURN_PAGE_SIZE,
      ...(cursor ? { cursor } : {})
    })
    latest ??= data[0]
    for (const turn of data) {
      if (turn.id === seenTurnId) return { latest, fresh }
      fresh.push(turn)
    }
    if (!nextCursor) break
    cursor = nextCursor
  }
  return { latest, fresh }
}

function hasEnded(turn: ChatTurn): boolean {
  return turn.status === 'completed' || turn.status === 'failed' || turn.status === 'cancelled'
}

export function isThreadNotFound(error: unknown): boolean {
  const { rpcCode, data } = readAppServerErrorFields(error)
  return data?.code === 'ThreadNotFound' || rpcCode === -32010
}
