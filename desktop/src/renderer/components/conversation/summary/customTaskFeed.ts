import type { BackgroundTaskSummary } from '@dotcraft/sdk/contracts'
import type { SummaryServices } from './summaryServices'

export interface SummaryCustomTask {
  readonly taskId: string
  readonly kind: string
  readonly displayName: string
  readonly label: string
  readonly status: string
  readonly callId: string | null
  readonly startedAt: string | null
}

export interface CustomTaskFeed {
  refresh(): Promise<boolean>
  stop(taskId: string): Promise<void>
  dispose(): void
}

function isActiveStatus(status: string): boolean {
  return status === 'running' || status === 'stopping'
}

function toSummaryCustomTask(task: BackgroundTaskSummary): SummaryCustomTask {
  return {
    taskId: task.taskId,
    kind: task.kind,
    displayName: task.displayName,
    label: task.label,
    status: task.status,
    callId: task.callId ?? null,
    startedAt: task.startedAt ?? null
  }
}

export function createCustomTaskFeed(
  services: Pick<SummaryServices, 'appServer'>,
  threadId: string,
  onChange: (tasks: readonly SummaryCustomTask[]) => void
): CustomTaskFeed {
  let disposed = false
  let generation = 0
  let inFlight: Promise<boolean> | null = null
  let queued = false
  const scope = services.appServer.connectionKey()
  const tasks = new Map<string, SummaryCustomTask>()
  const current = (): boolean => !disposed && scope !== '' && services.appServer.connectionKey() === scope

  const publish = (): void => {
    if (!current()) return
    onChange([...tasks.values()])
  }

  const refresh = (): Promise<boolean> => {
    if (!current()) return Promise.resolve(false)
    if (inFlight) {
      queued = true
      return inFlight
    }
    const started = generation
    const work = async (): Promise<boolean> => {
      let ok = false
      do {
        queued = false
        try {
          const result = await services.appServer.request('backgroundTask/list', { threadId, runningOnly: true })
          if (!current() || started !== generation) return false
          tasks.clear()
          const listed = Array.isArray(result?.tasks) ? result.tasks : []
          for (const item of listed) {
            if (!isActiveStatus(item.status)) continue
            tasks.set(item.taskId, toSummaryCustomTask(item))
          }
          publish()
          ok = true
        } catch {
          if (!current() || started !== generation) return false
          ok = false
        }
      } while (queued)
      return ok
    }
    const pending = work().finally(() => { if (inFlight === pending) inFlight = null })
    inFlight = pending
    return pending
  }

  const stopChanged = services.appServer.onNotification('backgroundTask/changed', (params) => {
    if (params.threadId !== threadId) return
    void refresh()
  })

  const stopConnection = services.appServer.onConnectionChange((connected) => {
    generation += 1
    inFlight = null
    queued = false
    if (!connected && !disposed) {
      tasks.clear()
      onChange([])
    }
  })

  return {
    refresh,
    async stop(taskId: string): Promise<void> {
      if (!current()) return
      const requestGeneration = generation
      try {
        const result = await services.appServer.request('backgroundTask/stop', { threadId, taskId })
        if (!current() || requestGeneration !== generation) return
        const updated = result?.task
        if (updated && isActiveStatus(updated.status)) {
          tasks.set(updated.taskId, toSummaryCustomTask(updated))
        } else {
          tasks.delete(taskId)
        }
        publish()
      } catch (error) {
        if (!current() || requestGeneration !== generation) return
        await refresh()
        if (current() && requestGeneration === generation) throw error
      }
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      generation += 1
      stopChanged()
      stopConnection()
    }
  }
}
