import type { ConversationItem } from '../types/conversation'
import { resolveCoreToolRenderPlan } from './toolRendererRegistry'
import { resolveDesktopPluginToolRenderer } from '../plugins/desktopPluginRegistry'
import { resolveToolKind } from './toolKind'
import { isMcpAppCandidate } from './mcpAppCandidate'
import { isToolExecutionFailure } from './toolCallDisplay'
import { isSubAgentEndingNotice, subAgentEndingInterrupted } from './subAgentEndings'
import { isSideChatMainMessage } from '../components/conversation/SideChatMainMessageRow'

export type ToolGroupCategory = 'explore' | 'write' | 'shell' | 'web' | 'subagent' | 'board'

export type AggregatedToolCall =
  | { kind: 'single'; item: ConversationItem }
  | { kind: 'reasoning'; item: ConversationItem }
  | { kind: 'group'; items: ConversationItem[] }
  | { kind: 'active'; items: ConversationItem[] }
  | { kind: 'subagents'; items: ConversationItem[] }
  | { kind: 'subagentEndings'; items: ConversationItem[] }

interface ToolItemLiveContext {
  turnRunning?: boolean
}

type ToolRunRole = 'grouped' | 'own' | 'subagent'

const OWN_ROW_FAMILIES = new Set(['createPlan', 'automation', 'agentBuilder', 'requestUserInput', 'task', 'channel', 'worktree'])

function getToolRunRole(item: ConversationItem): ToolRunRole {
  if (isMcpAppCandidate(item)) return 'own'
  if (resolveToolKind(item) === 'workflow') return 'own'
  const presentationId = item.presentation?.presentationId
  if (presentationId && resolveDesktopPluginToolRenderer(presentationId)) return 'own'
  const plan = resolveCoreToolRenderPlan(item)
  if (plan?.family === 'subagent') {
    const operation = plan.options.operation
    if (operation === 'spawn') return 'subagent'
    return operation === 'sendMessage' && !isToolExecutionFailure(item) && !isSideChatMainMessage(operation, item.arguments)
      ? 'grouped'
      : 'own'
  }
  return plan && OWN_ROW_FAMILIES.has(plan.family) ? 'own' : 'grouped'
}

function isToolCallAwaitingResult(item: ConversationItem): boolean {
  return item.type === 'toolCall'
    && item.status === 'completed'
    && item.result === undefined
    && item.success === undefined
}

function hasIncompleteShellExecution(item: ConversationItem): boolean {
  return item.terminalRunning === true || (item.executionStatus != null
    ? item.executionStatus === 'inProgress'
    : item.status !== 'completed')
}

function hasLiveBackgroundTerminal(item: ConversationItem): boolean {
  return Boolean(item.terminalSessionId) && item.terminalBackgrounded === true && item.terminalRunning === true
}

export function isShellExecutionUnconfirmed(item: ConversationItem): boolean {
  return resolveCoreFallbackPlan(item)?.family === 'shell'
    && hasIncompleteShellExecution(item) && !hasLiveBackgroundTerminal(item)
}

export function isToolItemLive(
  item: ConversationItem,
  context: ToolItemLiveContext = {}
): boolean {
  const plan = resolveCoreFallbackPlan(item)
  if (plan?.family !== 'shell') {
    return item.status !== 'completed'
      || (context.turnRunning === true && isToolCallAwaitingResult(item))
  }

  return context.turnRunning === true
    ? hasIncompleteShellExecution(item) || (item.executionStatus == null && isToolCallAwaitingResult(item))
    : hasLiveBackgroundTerminal(item)
}

export type ShellBackgroundState = 'backgroundRunning' | 'backgroundStopped'

export function resolveShellBackgroundState(
  item: ConversationItem,
  context: ToolItemLiveContext = {}
): ShellBackgroundState | null {
  if (context.turnRunning === true || resolveCoreFallbackPlan(item)?.family !== 'shell') return null
  if (hasLiveBackgroundTerminal(item)) return 'backgroundRunning'
  return item.executionStatus === 'cancelled' && item.terminalSessionId && item.terminalBackgrounded !== false && item.success === true
    ? 'backgroundStopped' : null
}

function resolveCoreFallbackPlan(item: ConversationItem) {
  const presentationId = item.presentation?.presentationId
  return presentationId && resolveDesktopPluginToolRenderer(presentationId)
    ? null
    : resolveCoreToolRenderPlan(item)
}

function isReasoning(item: ConversationItem): boolean {
  return item.type === 'reasoningContent'
}

function getSubAgentEndingKey(item: ConversationItem): string {
  const ref = item.triggerRefId?.trim()
  if (ref) return `ref:${ref}`
  const label = item.triggerLabel?.trim()
  if (label) return `label:${label}`
  return `id:${item.id}`
}

function groupSubAgentEndings(items: readonly ConversationItem[]): ConversationItem[][] {
  const deduped: ConversationItem[] = []
  const slotByKey = new Map<string, number>()
  for (const item of items) {
    const key = getSubAgentEndingKey(item)
    const slot = slotByKey.get(key)
    if (slot === undefined) {
      slotByKey.set(key, deduped.length)
      deduped.push(item)
    } else {
      deduped[slot] = item
    }
  }
  const finished: ConversationItem[] = []
  const interrupted: ConversationItem[] = []
  let interruptedFirst: boolean | null = null
  for (const item of deduped) {
    const isInterrupted = subAgentEndingInterrupted(item)
    if (interruptedFirst === null) interruptedFirst = isInterrupted
    if (isInterrupted) interrupted.push(item)
    else finished.push(item)
  }
  const groups = interruptedFirst ? [interrupted, finished] : [finished, interrupted]
  return groups.filter((group) => group.length > 0)
}

interface ToolRunSegment {
  grouped: ConversationItem[]
  spawns: ConversationItem[]
  endings: ConversationItem[]
  firstGroupedOrder: number
  firstSpawnOrder: number
  firstEndingOrder: number
  nextOrder: number
}

function createToolRunSegment(): ToolRunSegment {
  return {
    grouped: [],
    spawns: [],
    endings: [],
    firstGroupedOrder: Number.POSITIVE_INFINITY,
    firstSpawnOrder: Number.POSITIVE_INFINITY,
    firstEndingOrder: Number.POSITIVE_INFINITY,
    nextOrder: 0
  }
}

function pushSettledSegment(
  entries: AggregatedToolCall[],
  segment: ConversationItem[],
  isItemTurnRunning: (item: ConversationItem) => boolean
): void {
  let bucket: ConversationItem[] = []
  const flush = (): void => {
    if (bucket.filter((item) => !isReasoning(item)).length > 1) {
      entries.push({ kind: 'group', items: bucket })
    } else {
      for (const item of bucket) entries.push(isReasoning(item) ? { kind: 'reasoning', item } : { kind: 'single', item })
    }
    bucket = []
  }
  for (const item of segment) {
    const turnRunning = isItemTurnRunning(item)
    if (!isReasoning(item) && (isToolItemLive(item, { turnRunning }) || isShellExecutionUnconfirmed(item))) {
      flush()
      entries.push({ kind: 'single', item })
    } else {
      bucket.push(item)
    }
  }
  flush()
}

function pushSubAgentEntries(
  entries: AggregatedToolCall[],
  segment: ToolRunSegment,
  position: 'leading' | 'trailing'
): void {
  const ordered: Array<{ order: number; emit: () => void }> = []
  const matchesPosition = (order: number): boolean => position === 'leading'
    ? order < segment.firstGroupedOrder
    : order > segment.firstGroupedOrder

  if (segment.spawns.length > 0 && matchesPosition(segment.firstSpawnOrder)) {
    ordered.push({
      order: segment.firstSpawnOrder,
      emit: () => {
        entries.push(segment.spawns.length > 1
          ? { kind: 'subagents', items: segment.spawns }
          : { kind: 'single', item: segment.spawns[0] })
      }
    })
  }

  if (segment.endings.length > 0 && matchesPosition(segment.firstEndingOrder)) {
    ordered.push({
      order: segment.firstEndingOrder,
      emit: () => {
        for (const group of groupSubAgentEndings(segment.endings)) {
          entries.push({ kind: 'subagentEndings', items: group })
        }
      }
    })
  }

  ordered.sort((a, b) => a.order - b.order)
  for (const entry of ordered) entry.emit()
}

export function planToolRunRender(
  run: ConversationItem[],
  context: {
    isRunning: boolean
    isTrailingRun: boolean
    isItemTurnRunning?: (item: ConversationItem) => boolean
  }
): AggregatedToolCall[] {
  const entries: AggregatedToolCall[] = []
  const isItemTurnRunning = context.isItemTurnRunning ?? (() => context.isRunning)
  let segment = createToolRunSegment()

  const flushSegment = (active: boolean): void => {
    pushSubAgentEntries(entries, segment, 'leading')
    if (active && segment.grouped.some((item) => !isReasoning(item))) {
      entries.push({ kind: 'active', items: segment.grouped })
    } else {
      pushSettledSegment(entries, segment.grouped, isItemTurnRunning)
    }
    pushSubAgentEntries(entries, segment, 'trailing')
    segment = createToolRunSegment()
  }

  for (const item of run) {
    if (isSubAgentEndingNotice(item)) {
      if (segment.endings.length === 0) segment.firstEndingOrder = segment.nextOrder
      segment.nextOrder += 1
      segment.endings.push(item)
      continue
    }
    if (isReasoning(item)) {
      segment.grouped.push(item)
      continue
    }
    const role = getToolRunRole(item)
    if (role === 'grouped') {
      if (segment.firstGroupedOrder === Number.POSITIVE_INFINITY) segment.firstGroupedOrder = segment.nextOrder
      segment.nextOrder += 1
      segment.grouped.push(item)
      continue
    }
    if (role === 'subagent') {
      if (segment.spawns.length === 0) segment.firstSpawnOrder = segment.nextOrder
      segment.nextOrder += 1
      segment.spawns.push(item)
      continue
    }
    flushSegment(false)
    entries.push({ kind: 'single', item })
  }
  flushSegment(context.isRunning && context.isTrailingRun)
  return entries
}
