import type { AutomationDefinition, AutomationReadResult } from '@dotcraft/sdk/contracts'
import { readAppServerErrorFields } from '../../shared/appServerError'
import type { OwnedThreadRecord } from '../../shared/ownedThreads'
import type { DesktopOwnedThreads } from './ownedThreads'

const METHOD_NOT_FOUND = -32601

type Request = <T = unknown>(method: string, params?: unknown) => Promise<T>

export async function syncHeldTasks(
  ownedThreads: DesktopOwnedThreads,
  request: Request,
  record: OwnedThreadRecord,
  next: Pick<OwnedThreadRecord, 'paused' | 'archived'>
): Promise<OwnedThreadRecord | null> {
  const { threadId } = record
  const hold = next.paused || next.archived
  const from = hold ? 'active' : 'paused'
  const to = hold ? 'paused' : 'active'
  const held = new Set(record.heldTaskIds)
  const changed: AutomationDefinition[] = []

  const restoring = record.archived && !next.archived
  if (restoring) await request('thread/unarchive', { threadId })
  try {
    const tasks = hold || held.size > 0 ? await listTasks(request, held.size === 0) : []
    for (const task of tasks) {
      if (task.executionMode !== 'thread' || task.targetThreadId !== threadId) continue
      if (task.status !== from) continue
      if (!hold && !held.has(task.id)) continue
      changed.push(await setStatus(request, task, to))
      if (hold) held.add(task.id)
    }
    if (!record.archived && next.archived) await request('thread/archive', { threadId })
  } catch (error) {
    const rollback = await Promise.allSettled(changed.map(async (task) => {
      await setStatus(request, task, from)
      if (hold) held.delete(task.id)
    }))
    if (hold && rollback.some((result) => result.status === 'rejected')) {
      ownedThreads.setHold(threadId, record, [...held])
    }
    if (restoring) await request('thread/archive', { threadId })
    throw error
  }
  return ownedThreads.setHold(threadId, next, hold ? [...held] : [])
}

async function listTasks(request: Request, optional: boolean): Promise<AutomationDefinition[]> {
  try {
    const { automations = [] } = await request<{ automations?: AutomationDefinition[] }>('automation/list', {})
    return automations
  } catch (error) {
    if (optional && readAppServerErrorFields(error).rpcCode === METHOD_NOT_FOUND) return []
    throw error
  }
}

async function setStatus(request: Request, task: AutomationDefinition, status: 'active' | 'paused'): Promise<AutomationDefinition> {
  const { automation } = await request<AutomationReadResult>('automation/update', {
    automationId: task.id,
    expectedVersion: task.version,
    automation: {
      name: task.name,
      prompt: task.prompt,
      status,
      executionMode: task.executionMode,
      targetThreadId: task.targetThreadId,
      workspaceMode: task.workspaceMode,
      approvalPolicy: task.approvalPolicy,
      schedule: task.schedule,
      notificationPolicy: task.notificationPolicy
    }
  })
  return automation
}
