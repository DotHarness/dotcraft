import type { DesktopPluginSubAgent } from '@dotcraft/plugin'
import { readHistoryPreview, THREAD_OPENING_PAGE } from '../../../utils/threadHistory'
import { retainWorkspaceAutomations, type SummaryAutomation } from './automationsCache'
import { readLocalConversationSeed } from './conversationSeed'
import { rolledBackTurns, toSummaryItem, type SummaryItem } from './sources'
import type { SummaryServices } from './summaryServices'
import type { SummaryCustomTask } from './customTaskFeed'
import type { SummaryTerminal } from './terminalFeed'
import { acquireThreadClient } from './threadClient'
import { retainThreadTaskFeed } from '../../../stores/threadTaskFeed'
import type { PlanTodoItem } from '../../../stores/conversationStore'

export type { SummaryAutomation } from './automationsCache'
export type { SummaryCustomTask } from './customTaskFeed'
export type { SummaryTerminal } from './terminalFeed'

export interface SummaryFeed {
  stop(): void
  refreshTerminals(): Promise<void>
  stopWorkflow(runId: string): Promise<void>
  stopTerminal(sessionId: string): Promise<void>
  stopCustomTask(taskId: string): Promise<void>
  runAutomation(automationId: string): Promise<void>
  setAutomationPaused(automationId: string, paused: boolean): Promise<void>
  deleteAutomation(automationId: string): Promise<void>
}

export interface SummaryPlan {
  readonly title: string
  readonly intro: string
  readonly todos: readonly PlanTodoItem[]
  readonly done: number
  readonly total: number
}

export interface SummaryWorkflow {
  readonly runId: string
  readonly name: string
  readonly paused: boolean
  readonly startedAt: string | null
}

export interface SummaryState {
  readonly ready: boolean
  readonly workflows: readonly SummaryWorkflow[]
  readonly subagents: readonly DesktopPluginSubAgent[]
  readonly automations: readonly SummaryAutomation[]
  readonly plan: SummaryPlan | null
  readonly items: readonly SummaryItem[]
  readonly terminals: readonly SummaryTerminal[]
  readonly customTasks: readonly SummaryCustomTask[]
}

const TURN_PAGE_LIMIT = 100

export function startSummaryFeed(
  services: SummaryServices,
  threadId: string,
  onChange: (state: SummaryState) => void,
  onInvalidate?: () => void
): SummaryFeed {
  const { appServer } = services
  const acquired = acquireThreadClient(appServer, threadId)
  const { client, owned } = acquired
  const seed = readLocalConversationSeed(threadId)
  const automationsCache = retainWorkspaceAutomations(appServer, threadId)

  let disposed = false
  let historyLoaded = false
  const pendingItems: SummaryItem[] = []
  let reconcileInFlight = false
  let reconcileQueued = false
  let pendingLoads = 4
  let state: SummaryState = {
    ready: false,
    workflows: [],
    subagents: services.subagents.list(threadId),
    automations: automationsCache.list(threadId),
    plan: toPlan(seed.plan),
    items: seed.items,
    terminals: [],
    customTasks: []
  }

  const publish = (patch: Partial<SummaryState>): void => {
    if (disposed) return
    state = { ...state, ...patch }
    onChange(state)
  }

  const tasks = retainThreadTaskFeed(services.appServer, threadId)
  for (const entry of seed.commandExecutions) tasks.observeCommandExecution(entry.item, entry.turnId)
  if (seed.items.length > 0) tasks.addItems(seed.items)
  const stopTasks = tasks.subscribe(values => publish(values))

  const addItems = (incoming: readonly SummaryItem[]): void => {
    if (incoming.length === 0) return
    const next = [...state.items]
    const keyOf = (item: SummaryItem): string => `${item.turnId}:${item.id}`
    const positions = new Map(next.map((item, index) => [keyOf(item), index]))
    for (const item of incoming) {
      const position = positions.get(keyOf(item))
      if (position === undefined) {
        positions.set(keyOf(item), next.length)
        next.push(item)
      } else {
        next[position] = item
      }
    }
    publish({ items: next })
    tasks.addItems(incoming)
  }

  const settleLoad = (): void => {
    pendingLoads -= 1
    if (pendingLoads === 0) publish({ ready: true })
  }

  const loadHistory = async (): Promise<void> => {
    if (seed.historyHeadLoaded) {
      const loaded: SummaryItem[] = []
      try {
        if (seed.truncatedTurns.length > 0) {
          const hydratedByTurn = await Promise.all(seed.truncatedTurns.map(async (turn) => {
            try {
              const recent = await readHistoryPreview(() => client.request('thread/items/list', {
                threadId, turnId: turn.id, sortDirection: 'descending', limit: 100
              }), () => !disposed)
              return [...(recent.data ?? [])].reverse().map((entry) => entry.item)
            } catch {
              return []
            }
          }))
          if (disposed) return
          for (const [index, turn] of seed.truncatedTurns.entries()) {
            for (const raw of hydratedByTurn[index]) {
              tasks.observeCommandExecution(raw, turn.id)
              const item = toSummaryItem(raw, turn.id)
              if (item) loaded.push(item)
            }
          }
        }
      } finally {
        if (!disposed) {
          historyLoaded = true
          addItems([...loaded, ...pendingItems.splice(0)])
        }
      }
      return
    }

    const loaded: SummaryItem[] = []
    try {
      const page = await client.request('thread/turns/list', {
        threadId, sortDirection: 'descending', ...THREAD_OPENING_PAGE
      })
      if (disposed) return
      const turns = [...(page.data ?? [])].reverse()
      const itemsByTurn = await Promise.all(turns.map(async (turn) => {
        const items = turn.items ?? []
        if (turn.itemCount == null || turn.itemCount <= items.length) return items
        try {
          const recent = await readHistoryPreview(() => client.request('thread/items/list', {
            threadId, turnId: turn.id, sortDirection: 'descending', limit: 100
          }), () => !disposed)
          const hydrated = [...(recent.data ?? [])].reverse().map((entry) => entry.item)
          const hydratedIds = new Set(hydrated.map(item => item.id))
          return [...items.filter(item => !hydratedIds.has(item.id)), ...hydrated]
        } catch {
          return items
        }
      }))
      if (disposed) return
      for (const [index, turn] of turns.entries()) {
        for (const raw of itemsByTurn[index]) {
          tasks.observeCommandExecution(raw, turn.id)
          const item = toSummaryItem(raw, turn.id)
          if (item) loaded.push(item)
        }
      }
    } catch {
      loaded.length = 0
    } finally {
      if (!disposed) {
        historyLoaded = true
        addItems([...loaded, ...pendingItems.splice(0)])
      }
    }
  }

  const syncAutomations = (): void => {
    const next = automationsCache.list(threadId)
    if (!sameAutomations(state.automations, next)) publish({ automations: next })
  }

  const loadAutomations = async (): Promise<void> => {
    await automationsCache.ensure()
    if (!disposed) syncAutomations()
  }

  const loadThread = async (): Promise<void> => {
    if (seed.historyHeadLoaded) return
    try {
      const result = await client.request('thread/read', { threadId })
      if (disposed) return
      publish({ plan: toPlan(result.thread?.plan) })
    } catch {
      return
    }
  }

  const reconcileRollback = async (): Promise<void> => {
    if (disposed || !historyLoaded) return
    if (reconcileInFlight) {
      reconcileQueued = true
      return
    }
    reconcileInFlight = true
    const snapshot = state.items
    try {
      const page = await client.request('thread/turns/list', {
        threadId,
        sortDirection: 'descending',
        limit: TURN_PAGE_LIMIT
      })
      if (disposed) return
      const recent = (page.data ?? []).map((turn) => ({ id: turn.id, startedAt: turn.startedAt }))
      const removed = rolledBackTurns(snapshot, recent, !page.nextCursor)
      if (removed.size > 0) publish({ items: state.items.filter((item) => !removed.has(item.turnId)) })
    } catch {
      return
    } finally {
      reconcileInFlight = false
      if (reconcileQueued && !disposed) {
        reconcileQueued = false
        void reconcileRollback()
      }
    }
  }

  const stopSubAgents = services.subagents.onChange(threadId, (subagents) => publish({ subagents }))

  const stopItems = client.onNotification('item/completed', (params) => {
    if (params.threadId !== threadId) return
    tasks.observeCommandExecution(params.item, params.turnId)
    const item = toSummaryItem(params.item, params.turnId)
    if (!item) return
    if (historyLoaded) addItems([item])
    else {
      tasks.addItems([item])
      pendingItems.push(item)
    }
  })

  const stopPlan = client.onNotification('plan/updated', (params) => {
    if (params.threadId !== threadId) return
    publish({ plan: toPlan(params) })
  })

  const stopAutomations = automationsCache.subscribe(syncAutomations)

  const stopTurnStarted = client.onNotification('turn/started', (params) => {
    if (params.turn.threadId === threadId) void reconcileRollback()
  })

  const stopRuntime = client.onNotification('thread/status/changed', (params) => {
    if (params.threadId !== threadId) return
    if (params.runtime?.running === false) void tasks.refresh()
    void reconcileRollback()
  })

  const stopConnection = owned
    ? client.onConnectionChange((connected) => {
      if (!connected) onInvalidate?.()
    })
    : () => undefined

  onChange(state)
  for (const load of [loadHistory, loadAutomations, loadThread, tasks.ensure]) void load().finally(settleLoad)

  return {
    refreshTerminals: async () => { await tasks.refresh() },
    stopWorkflow: tasks.stopWorkflow,
    stopTerminal: tasks.stopTerminal,
    stopCustomTask: tasks.stopCustomTask,
    async runAutomation(automationId: string) {
      await client.request('automation/run', { automationId })
    },
    async setAutomationPaused(automationId: string, paused: boolean) {
      const cached = state.automations.find((entry) => entry.id === automationId)?.definition ?? null
      const definition = cached ?? (await client.request('automation/read', { automationId })).automation
      const result = await client.request('automation/update', {
        automationId: definition.id,
        expectedVersion: definition.version,
        automation: {
          name: definition.name,
          prompt: definition.prompt,
          status: paused ? 'paused' : 'active',
          executionMode: definition.executionMode,
          targetThreadId: definition.executionMode === 'thread' ? definition.targetThreadId : null,
          workspaceMode: definition.workspaceMode,
          agentProfileId: definition.executionMode === 'independent' ? definition.agentProfileId : null,
          approvalPolicy: definition.approvalPolicy,
          schedule: definition.schedule,
          notificationPolicy: definition.notificationPolicy
        }
      })
      if (!disposed && result.automation) automationsCache.upsert(result.automation)
    },
    async deleteAutomation(automationId: string) {
      await client.request('automation/delete', { automationId })
      if (!disposed) automationsCache.remove(automationId)
    },
    stop() {
      disposed = true
      stopSubAgents()
      stopItems()
      stopPlan()
      stopAutomations()
      stopTasks()
      stopTurnStarted()
      stopRuntime()
      stopConnection()
      automationsCache.release()
      tasks.release()
      acquired.dispose()
    }
  }
}

function sameAutomations(a: readonly SummaryAutomation[], b: readonly SummaryAutomation[]): boolean {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index]
    const right = b[index]
    if (
      left.id !== right.id
      || left.name !== right.name
      || left.status !== right.status
      || left.nextRunAt !== right.nextRunAt
      || left.definition?.version !== right.definition?.version
    ) return false
  }
  return true
}

function toPlan(value: { title?: unknown; intro?: unknown; todos?: unknown } | null | undefined): SummaryPlan | null {
  if (!value) return null
  const title = typeof value.title === 'string' ? value.title.trim() : ''
  const intro = typeof value.intro === 'string' ? value.intro.trim() : ''
  const todos = (Array.isArray(value.todos) ? value.todos : []).filter((todo: { content?: unknown }) =>
    typeof todo?.content === 'string' && todo.content.trim() !== '') as PlanTodoItem[]
  const counted = todos.filter((todo) => todo.status !== 'cancelled')
  if (!title && counted.length === 0) return null
  return { title, intro, todos, done: counted.filter((todo) => todo.status === 'completed').length, total: counted.length }
}
