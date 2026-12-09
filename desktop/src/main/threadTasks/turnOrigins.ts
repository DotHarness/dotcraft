import type { DesktopTurnTrigger, TurnOriginParams } from '../../shared/turnTriggers'

export interface CallingTurn {
  threadId?: string
  turnId?: string
}

interface TurnReader {
  request<T = unknown>(method: string, params?: unknown): Promise<T>
}

/** Origin for a Turn an agent starts from `caller`: the calling Turn is its parent, and that Turn's root is its root. */
export async function agentTurnOrigin(
  callerConnection: TurnReader,
  turnTrigger: DesktopTurnTrigger,
  caller: CallingTurn | undefined
): Promise<TurnOriginParams> {
  const parentThreadId = caller?.threadId
  const parentTurnId = caller?.turnId
  if (!parentThreadId || !parentTurnId) return { turnTrigger }
  return { turnTrigger, parentThreadId, parentTurnId, ...await readRoot(callerConnection, parentThreadId, parentTurnId) }
}

async function readRoot(connection: TurnReader, threadId: string, turnId: string): Promise<Pick<TurnOriginParams, 'rootThreadId' | 'rootTurnId'>> {
  try {
    let cursor: string | undefined
    do {
      const page = await connection.request<{
        data?: Array<{ id?: string; rootThreadId?: string | null; rootTurnId?: string | null }>
        nextCursor?: string | null
      }>('thread/turns/list', { threadId, sortDirection: 'descending', limit: 100, cursor })
      const turn = page.data?.find(candidate => candidate.id === turnId)
      if (turn) return turn.rootThreadId && turn.rootTurnId ? { rootThreadId: turn.rootThreadId, rootTurnId: turn.rootTurnId } : {}
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    return {}
  } catch {
    return {}
  }
}

export interface OriginTurn {
  turnTrigger?: string | null
  parentThreadId?: string | null
  items?: ReadonlyArray<{ type?: string; payload?: { deliveryMode?: string; triggerKind?: string } }>
}

const PERSON_TRIGGERS = new Set<string>(['user', 'nextStep'])

/** True when a person started the Turn, or their message joined it as guidance. */
export function personTookPart(turn: OriginTurn | undefined): boolean {
  if (!turn) return false
  if (!turn.parentThreadId && turn.turnTrigger && PERSON_TRIGGERS.has(turn.turnTrigger)) return true
  return (turn.items ?? []).some(item =>
    item.type === 'userMessage' && item.payload?.deliveryMode === 'guidance' && !item.payload.triggerKind?.trim())
}
