import type { InputPart, SessionItem, SessionTurn } from '@dotcraft/sdk/contracts'

export interface HistoryItem {
  id: string
  turnId: string
  type: string
  status: string
  payload: Record<string, unknown>
  createdAt: string
  completedAt: string | null
  partial: boolean
  outputDeferred?: boolean
}

export interface HistoryTurn {
  id: string
  status: string
  error: string | null
  providerError?: string | null
  startedAt?: string | null
  completedAt?: string | null
  /** Set while only the Turn's summary Items are loaded. */
  summary?: { itemCount: number }
  itemsCursor?: string | null
  loadedItemIds?: string[]
}

export interface Echo {
  clientId: string
  text: string
  parts?: InputPart[]
  added: boolean
}

export interface ChatHistory {
  items: HistoryItem[]
  turns: HistoryTurn[]
  echoes: Echo[]
  diffs?: Record<string, string>
  /** Cursor for the next page of older whole Turns; absent once the oldest Turn is loaded. */
  olderCursor?: string | null
}

export interface TurnPageEntry {
  turn: SessionTurn
  items: SessionItem[]
}

export interface HistoryDelta {
  kind: 'delta'
  itemId: string
  turnId: string
  itemType: 'agentMessage' | 'reasoningContent'
  delta: string
}

export type HistoryEvent =
  | { kind: 'item'; item: SessionItem }
  | HistoryDelta
  | { kind: 'turn'; turn: SessionTurn }
  | { kind: 'diff'; turnId: string; diff: string }

export function emptyHistory(): ChatHistory {
  return { items: [], turns: [], echoes: [] }
}

export function isComplete(item: Pick<HistoryItem, 'status'>): boolean {
  return item.status === 'completed' || item.status === 'failed' || item.status === 'cancelled'
}

function textOf(item: HistoryItem): string {
  return (item.payload.text as string | undefined) ?? ''
}

function clientIdOf(item: HistoryItem): string | undefined {
  return item.type === 'userMessage' ? (item.payload.clientUserMessageId as string | undefined) : undefined
}

export function itemFromWire(item: SessionItem): HistoryItem {
  return {
    id: item.id,
    turnId: item.turnId,
    type: item.type,
    status: item.status,
    payload: (item.payload ?? {}) as Record<string, unknown>,
    createdAt: item.createdAt,
    completedAt: item.completedAt ?? null,
    partial: false,
  }
}

export function itemFromEntry(entry: { item: SessionItem; outputDeferred?: boolean }): HistoryItem {
  const item = itemFromWire(entry.item)
  return entry.outputDeferred === true ? { ...item, outputDeferred: true } : item
}

function turnFromWire(turn: SessionTurn): HistoryTurn {
  return {
    id: turn.id,
    status: turn.status,
    error: turn.error ?? null,
    providerError: turn.providerError ?? null,
    startedAt: turn.startedAt,
    completedAt: turn.completedAt ?? null,
    ...(turn.itemsView === 'summary' ? { summary: { itemCount: turn.itemCount ?? 0 } } : {}),
  }
}

function pageItem(item: SessionItem): HistoryItem {
  const entry = itemFromWire(item)
  return entry
}

function fileChange(item: HistoryItem) {
  if (item.type !== 'toolResult') return null
  const content = item.payload.structuredContent as { kind?: string; diffDeferred?: boolean } | undefined
  return content?.kind === 'fileChange' ? content : null
}

export function deferredChangeCallId(item: HistoryItem): string | null {
  return fileChange(item)?.diffDeferred && typeof item.payload.callId === 'string' ? item.payload.callId : null
}

function hasArguments(item: HistoryItem): boolean {
  const args = item.payload.arguments
  return typeof args === 'string' ? args.length > 0 : Object.keys(args ?? {}).length > 0
}

function isDeferredOutput(item: HistoryItem): boolean {
  return item.outputDeferred === true
}

export function withItemDetails(history: ChatHistory, loaded?: readonly HistoryItem[]): ChatHistory {
  if (!loaded?.length) return history
  const byKey = new Map(loaded.map((item) => [JSON.stringify([item.turnId, item.id]), item]))
  let changed = false
  const items = history.items.map((existing) => {
    const next = byKey.get(JSON.stringify([existing.turnId, existing.id]))
    if (!next) return existing
    if (isDeferredOutput(next) && !isDeferredOutput(existing)) return existing
    changed = true
    return next
  })
  return changed ? { ...history, items } : history
}

export function withChangeDetails(history: ChatHistory, loaded?: readonly HistoryItem[]): ChatHistory {
  if (!loaded?.length) return history
  const callKey = (item: HistoryItem) => JSON.stringify([item.turnId, item.payload.callId])
  const itemKey = (item: HistoryItem) => JSON.stringify([item.turnId, item.id, item.payload.callId])
  const edits = new Set(history.items.filter(fileChange).map(callKey))
  if (!edits.size) return history

  const details = new Map<string, HistoryItem>()
  for (const item of loaded) {
    if (item.type === 'toolCall') {
      if (edits.has(callKey(item)) && hasArguments(item)) details.set(itemKey(item), item)
    } else {
      const change = fileChange(item)
      if (change && !change.diffDeferred) details.set(itemKey(item), item)
    }
  }
  const items = history.items.map((item) => {
    if (item.type === 'toolCall' ? hasArguments(item) : !deferredChangeCallId(item)) return item
    return details.get(itemKey(item)) ?? item
  })
  return { ...history, items }
}

/** The newest page of whole Turns, oldest first. */
export function historyFromTurns(page: TurnPageEntry[], olderCursor: string | null): ChatHistory {
  return {
    items: page.flatMap((entry) => entry.items.map(pageItem)),
    turns: page.map((entry) => turnFromWire(entry.turn)),
    echoes: [],
    olderCursor,
  }
}

/** Puts a page of older whole Turns before the loaded ones, skipping any already present. */
export function prependTurns(history: ChatHistory, page: TurnPageEntry[], olderCursor: string | null): ChatHistory {
  const known = new Set(history.turns.map((turn) => turn.id))
  const older = page.filter((entry) => !known.has(entry.turn.id))
  return {
    ...history,
    items: [...older.flatMap((entry) => entry.items.map(pageItem)), ...history.items],
    turns: [...older.map((entry) => turnFromWire(entry.turn)), ...history.turns],
    olderCursor,
  }
}

export function replaceTurnItems(history: ChatHistory, turnId: string, items: HistoryItem[], nextCursor: string | null = null): ChatHistory {
  const turn = history.turns.find((candidate) => candidate.id === turnId)
  if (!turn?.summary) return history
  const first = history.items.findIndex((item) => item.turnId === turnId)
  const later = new Set(history.turns.slice(history.turns.indexOf(turn) + 1).map((candidate) => candidate.id))
  const at = first >= 0 ? first : history.items.findIndex((item) => later.has(item.turnId))
  const rest = history.items.filter((item) => item.turnId !== turnId)
  const position = at < 0 ? rest.length : at
  const existing = history.items.filter((item) => item.turnId === turnId)
  const merged = new Map(items.map((item) => [item.id, item]))
  for (const item of existing) {
    const read = merged.get(item.id)
    if (!read || (isComplete(item) && !isComplete(read)) || (!isDeferredOutput(item) && isDeferredOutput(read))) merged.set(item.id, item)
  }
  const loadedIds = [...new Set([...(turn.loadedItemIds ?? []), ...items.map((item) => item.id)])]
  const order = [...new Set([...loadedIds, ...existing.map((item) => item.id)])]
  const { summary: _summary, ...loaded } = turn
  return {
    ...history,
    items: [...rest.slice(0, position), ...order.map((id) => merged.get(id)!), ...rest.slice(position)],
    turns: history.turns.map((candidate) => (candidate === turn ? { ...(nextCursor ? turn : loaded), itemsCursor: nextCursor, loadedItemIds: loadedIds } : candidate)),
  }
}

function indexOf(history: ChatHistory, turnId: string, id: string): number {
  return history.items.findIndex((item) => item.turnId === turnId && item.id === id)
}

function upsertItem(history: ChatHistory, incoming: HistoryItem): ChatHistory {
  const clientId = clientIdOf(incoming)
  const echoes = clientId ? history.echoes.filter((echo) => echo.clientId !== clientId) : history.echoes
  const index = indexOf(history, incoming.turnId, incoming.id)
  if (index < 0) return {
    ...history, items: [...history.items, incoming], echoes,
    turns: history.turns.map((turn) => turn.id === incoming.turnId && turn.summary
      ? { ...turn, summary: { itemCount: turn.summary.itemCount + 1 } } : turn),
  }
  const existing = history.items[index]
  if (!isComplete(incoming) && isComplete(existing)) return { ...history, echoes }
  const next = isComplete(incoming)
    ? incoming
    : {
        ...incoming,
        partial: existing.partial,
        payload: { ...incoming.payload, text: textOf(existing).length > textOf(incoming).length ? textOf(existing) : textOf(incoming) },
      }
  const items = [...history.items]
  items[index] = next
  return { ...history, items, echoes }
}

export function applyDeltas(history: ChatHistory, deltas: readonly HistoryDelta[]): ChatHistory {
  if (deltas.length === 0) return history
  const indexes = new Map(history.items.map((item, index) => [JSON.stringify([item.turnId, item.id]), index]))
  let items = history.items
  for (const delta of deltas) {
    const key = JSON.stringify([delta.turnId, delta.itemId])
    const index = indexes.get(key)
    if (index === undefined) {
      if (items === history.items) items = [...items]
      indexes.set(key, items.length)
      items.push({
        id: delta.itemId,
        turnId: delta.turnId,
        type: delta.itemType,
        status: 'started',
        payload: { text: '' },
        createdAt: '',
        completedAt: null,
        partial: true,
      })
      continue
    }
    const existing = items[index]
    if (isComplete(existing) || existing.partial) continue
    if (items === history.items) items = [...items]
    items[index] = { ...existing, payload: { ...existing.payload, text: textOf(existing) + delta.delta } }
  }
  return items === history.items ? history : { ...history, items }
}

function appendDelta(history: ChatHistory, delta: HistoryDelta): ChatHistory {
  const index = indexOf(history, delta.turnId, delta.itemId)
  if (index < 0) return applyDeltas(history, [delta])
  const existing = history.items[index]
  if (isComplete(existing) || existing.partial) return history
  const items = [...history.items]
  items[index] = { ...existing, payload: { ...existing.payload, text: textOf(existing) + delta.delta } }
  return { ...history, items }
}

function upsertTurn(history: ChatHistory, incoming: SessionTurn): ChatHistory {
  const turn = turnFromWire(incoming)
  const fullItems = isComplete(incoming) ? incoming.items : null
  const index = history.turns.findIndex((entry) => entry.id === turn.id)
  const turns = [...history.turns]
  if (index < 0) turns.push(turn)
  else turns[index] = fullItems ? turn : { ...turns[index], ...turn }
  const next = { ...history, turns }
  if (!fullItems) return (incoming.items ?? []).reduce((current, item) => upsertItem(current, itemFromWire(item)), next)

  const later = new Set(turns.slice(turns.indexOf(turn) + 1).map((entry) => entry.id))
  const at = history.items.findIndex((item) => item.turnId === turn.id || later.has(item.turnId))
  const rest = history.items.filter((item) => item.turnId !== turn.id)
  const position = at < 0 ? rest.length : at
  return restoreEchoes({
    ...next,
    items: [...rest.slice(0, position), ...fullItems.map(itemFromWire), ...rest.slice(position)],
  }, history.echoes)
}

export function applyEvent(history: ChatHistory, event: HistoryEvent): ChatHistory {
  switch (event.kind) {
    case 'item':
      return upsertItem(history, itemFromWire(event.item))
    case 'delta':
      return appendDelta(history, event)
    case 'turn':
      return upsertTurn(history, event.turn)
    case 'diff':
      return { ...history, diffs: { ...history.diffs, [event.turnId]: event.diff } }
  }
}

export function applyEvents(history: ChatHistory, events: readonly HistoryEvent[]): ChatHistory {
  let pending: HistoryDelta[] = []
  for (const event of events) {
    if (event.kind === 'delta') pending.push(event)
    else {
      history = applyEvent(applyDeltas(history, pending), event)
      pending = []
    }
  }
  return applyDeltas(history, pending)
}

export function restoreEchoes(history: ChatHistory, echoes: Echo[]): ChatHistory {
  const acknowledged = new Set(history.items.map(clientIdOf))
  return { ...history, echoes: echoes.filter((echo) => !acknowledged.has(echo.clientId)) }
}
