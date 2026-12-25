import { WRAP_UP_TOOL } from '@dotcraft/sdk/wrap-up'
import { readAppServerErrorFields } from '../../shared/appServerError'
import { parsePullRequestEvent } from '../../shared/pullRequestEvent'
import { turnWrapUp, type LinkedTurnItem } from '../threadTasks/linkedChatReports'
import { personTookPart } from '../threadTasks/turnOrigins'
import type { PullThread } from '../threadPulls/repositories'
import type { PullWatch } from './pullWatchStore'

const TURN_PAGE_SIZE = 20
const MAX_TURN_PAGES = 5
const STALE_EVENT_MS = 60_000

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

interface ThreadWire extends PullThread {
  status?: string
  displayName?: string | null
  attachedToThreadId?: string | null
  source?: { kind?: string } | null
  configuration?: { mode?: string; cwd?: string | null } | null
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

export type ChatRead = { status: 'read'; chat: ChatState; thread: PullThread } | { status: 'gone' } | { status: 'unsupported' }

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
    thread,
    chat: {
      title: thread.displayName?.trim() || watch.chat.title,
      idle,
      free: idle && (!latest || hasEnded(latest)) && thread.configuration?.mode !== 'plan' && queued.length === 0,
      eventQueued: queued.some(matchesQueuedEvent),
      ...(matchedTurn ? { eventTurn: toOutcome(matchedTurn) } : {}),
      personTookPart: fresh.some(personTookPart),
      ...(latest ? { latest: toOutcome(latest) } : {}),
      endedTurnId: (latest && hasEnded(latest) ? latest : fresh.find(hasEnded))?.id ?? watch.seenTurnId
    }
  }
}

export function updateWatchFromChat(
  watch: PullWatch,
  chat: ChatState,
  commit: string,
  hasFindings: boolean,
  now: number
): void {
  watch.chat.title = chat.title
  watch.seenTurnId = chat.endedTurnId
  if (chat.personTookPart) watch.waiting = undefined

  const { eventTurn, latest } = chat
  if (watch.event && eventTurn) {
    if (eventTurn.ended) {
      watch.event = undefined
      if (eventTurn.failed) {
        watch.waiting = { reason: 'turnFailed', turnId: eventTurn.id, commit }
      } else if (eventTurn.blockingQuestion) {
        watch.waiting = { reason: 'question', turnId: eventTurn.id, commit }
      }
    } else {
      watch.event.turnId = eventTurn.id
    }
  } else if (watch.event && !chat.eventQueued && now - watch.event.sentAt >= STALE_EVENT_MS) {
    watch.event = undefined
  }

  if (hasFindings && !watch.event && !watch.waiting && latest?.blockingQuestion) {
    watch.waiting = { reason: 'question', turnId: latest.id, commit }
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
