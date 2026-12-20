import type { AutomationDefinition } from '@dotcraft/sdk/contracts'
import { readAppServerErrorFields } from '../../shared/appServerError'
import type { DesktopOwnedThreads } from './ownedThreads'

const METHOD_NOT_FOUND = -32601
const syncing = new Map<string, Promise<void>>()

type Request = <T = unknown>(method: string, params?: unknown) => Promise<T>

/** Matches the scheduled tasks that wake this thread to its state, pausing them while it is paused or archived. */
export function syncHeldTasks(ownedThreads: DesktopOwnedThreads, request: Request, threadId: string): Promise<void> {
  const work = (syncing.get(threadId) ?? Promise.resolve())
    .catch(() => undefined)
    .then(() => sync(ownedThreads, request, threadId))
    .finally(() => { if (syncing.get(threadId) === work) syncing.delete(threadId) })
  syncing.set(threadId, work)
  return work
}

async function sync(ownedThreads: DesktopOwnedThreads, request: Request, threadId: string): Promise<void> {
  const record = ownedThreads.findByThreadId(threadId)
  if (!record) return
  const hold = record.paused === true || record.archived === true
  const held = new Set(record.heldTaskIds)
  if (!hold && held.size === 0) return

  const tasks = (await listTasks(request)).filter((task) => task.executionMode === 'thread' && task.targetThreadId === threadId)
  if (hold) {
    for (const task of tasks.filter((candidate) => candidate.status === 'active')) {
      await setStatus(request, task, 'paused')
      held.add(task.id!)
      ownedThreads.setHeldTasks(threadId, [...held])
    }
    return
  }
  for (const task of tasks.filter((candidate) => held.has(candidate.id!) && candidate.status === 'paused')) {
    await setStatus(request, task, 'active')
    held.delete(task.id!)
    ownedThreads.setHeldTasks(threadId, [...held])
  }
  ownedThreads.setHeldTasks(threadId, [])
}

async function listTasks(request: Request): Promise<AutomationDefinition[]> {
  try {
    const { automations = [] } = await request<{ automations?: AutomationDefinition[] }>('automation/list', {})
    return automations
  } catch (error) {
    if (readAppServerErrorFields(error).rpcCode === METHOD_NOT_FOUND) return []
    throw error
  }
}

async function setStatus(request: Request, task: AutomationDefinition, status: 'active' | 'paused'): Promise<void> {
  await request('automation/update', {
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
}
