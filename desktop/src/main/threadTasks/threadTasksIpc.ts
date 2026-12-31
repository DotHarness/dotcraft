import { BrowserWindow } from 'electron'
import type { WindowIpcMain } from '../windowIpc'
import { sameFilePath } from '../../shared/workspaceProjectKey'
import {
  THREAD_TASKS_CHANGED_CHANNEL,
  type NewTaskPromptMode,
  type ThreadOfferAnswer,
  type ThreadTask,
  type ThreadTaskActionResult,
  type ThreadTaskStartOptions,
  type ThreadTaskStartResult
} from '../../shared/threadTasks'
import type { ThreadTaskConnection } from './childThreads'
import { callingThread } from './threadProjects'
import type { LinkedChatStart, LinkedChatSummary } from '../../shared/linkedChats'
import {
  CONDUCTOR_KEY,
  CONDUCTOR_SPACE_INSTRUCTIONS_LIMIT,
  CONDUCTOR_SPACE_NAME_LIMIT,
  spaceSharedMemory,
  type BackgroundCheckInRequest,
  type BackgroundCheckInResult,
  type ConductorScope,
  type OwnedChannelSnapshot,
  type OwnedThreadMemoryFile,
  type OwnedThreadMessage,
  type OwnedThreadRecord,
  type OwnedThreadRequest,
  type RunningThreadsSnapshot
} from '../../shared/ownedThreads'
import { readModelSelection } from '../../shared/modelPreference'
import { normalizeProjectAppearance } from '../../shared/projectAppearance'
import type { DesktopLinkedChats } from './linkedChats'
import type { DesktopOwnedChannelStore } from './ownedChannelStore'
import type { DesktopOwnedThreads } from './ownedThreads'
import { DesktopThreadTasks } from './threadTaskService'
import { ThreadTaskStore } from './threadTaskStore'

const NOT_CONNECTED = 'DotCraft is not connected.'

export interface DesktopThreadTasksRuntimeOptions {
  filePath: string
  linkedChats: DesktopLinkedChats
  getNewTaskPrompt(): NewTaskPromptMode
  notifyOffer(task: ThreadTask, ownerId?: number): void
  notifyWrapUpQuestion(threadId: string, turnId: string | undefined, callId: string, ownerId?: number): void
}

export function createDesktopThreadTasks(options: DesktopThreadTasksRuntimeOptions): DesktopThreadTasks {
  const store = new ThreadTaskStore(options.filePath)
  store.onChanged((snapshot) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(THREAD_TASKS_CHANGED_CHANNEL, snapshot)
    }
  })
  return new DesktopThreadTasks({
    store,
    linkedChats: options.linkedChats,
    getNewTaskPrompt: options.getNewTaskPrompt,
    notifyOffer: options.notifyOffer,
    notifyWrapUpQuestion: options.notifyWrapUpQuestion
  })
}

export interface ThreadTasksIpcHost {
  tasks: DesktopThreadTasks
  ownedThreads: DesktopOwnedThreads
  ownedChannels?: DesktopOwnedChannelStore
  markOwnedChannelRead?(threadId: string): void
  setViewingOwnedChannel?(threadId: string | null): void
  getConnection(threadId?: string): ThreadTaskConnection | null
  ensureOwnedThread(request: OwnedThreadRequest): Promise<OwnedThreadRecord>
  setOwnedThreadPaused?(threadId: string, paused: boolean): Promise<OwnedThreadRecord | null>
  setOwnedThreadArchived?(threadId: string, archived: boolean): Promise<OwnedThreadRecord | null>
  listOwnedMemory?(threadId: string): Promise<OwnedThreadMemoryFile[]>
  deleteOwnedMemoryFile?(threadId: string, fileName: string): Promise<void>
  deleteOwnedThread?(threadId: string): Promise<boolean>
  listRunningThreads?(options?: { conductorThreadId?: string; finishedSinceMs?: number }): Promise<RunningThreadsSnapshot>
  startOwnedCheckIn?(request: BackgroundCheckInRequest): Promise<BackgroundCheckInResult>
  sendOwnedMessage(message: OwnedThreadMessage): Promise<void>
}

export function registerThreadTasksIpc(host: ThreadTasksIpcHost, ipc: WindowIpcMain): void {
  ipc.handle('threadTasks:list', async (_event, value: unknown) => {
    const threadId = requireString(value, 'threadId')
    const connection = host.getConnection(threadId)
    if (connection) await host.tasks.reconcileQuestion(connection, threadId)
    const snapshot = host.tasks.snapshot(threadId)
    return { ...snapshot, tasks: snapshot.tasks.filter((task) => connection && sameFilePath(task.workspacePath, connection.workspacePath)) }
  })

  ipc.handle('threadTasks:linked-project', (_event, params: unknown): string | null => {
    const { threadId, targetThreadId } = isRecord(params) ? params : {}
    if (typeof threadId !== 'string' || typeof targetThreadId !== 'string') return null
    const connection = host.getConnection(threadId)
    return connection
      ? host.tasks.linkedChats?.linkedProjectBetween(callingThread(connection, threadId), targetThreadId) ?? null
      : null
  })

  ipc.handle('threadTasks:linked-chats', (_event, value: unknown): LinkedChatSummary[] => {
    const threadId = requireString(value, 'threadId')
    const links = host.tasks.linkedChats?.listForThread(threadId) ?? []
    return links.map(({ child, status, waitingFor, detail, progress, todos, followed, unread, git, pulls, createdAt }) => ({
      threadId: child.threadId,
      projectId: child.projectId,
      projectName: child.projectName,
      workspacePath: child.workspacePath,
      title: child.title,
      status,
      ...(waitingFor ? { waitingFor } : {}),
      ...(detail ? { detail } : {}),
      ...(progress ? { progress } : {}),
      ...(todos?.length ? { todos } : {}),
      ...(followed ? { followed } : {}),
      ...(unread ? { unread } : {}),
      ...(git ? { git } : {}),
      ...(pulls ? { pulls } : {}),
      createdAt
    }))
  })

  ipc.handle('threadTasks:unfollow-linked-chat', (_event, params: unknown): ThreadTaskActionResult => {
    const record = isRecord(params) ? params : {}
    const threadId = requireString(record.threadId, 'threadId')
    const childThreadId = requireString(record.childThreadId, 'childThreadId')
    const projectId = requireString(record.projectId, 'projectId')
    const connection = host.getConnection(threadId)
    const linkedChats = host.tasks.linkedChats
    if (!connection || !linkedChats) return { ok: false, error: NOT_CONNECTED }
    const link = linkedChats.find(callingThread(connection, threadId), childThreadId, projectId)
    if (link) linkedChats.unlink(link)
    return { ok: true }
  })

  ipc.handle('threadTasks:linked-chat-starts', (): LinkedChatStart[] =>
    (host.tasks.linkedChats?.startedLinks() ?? []).map(({ parent, child }) => ({
      threadId: child.threadId,
      projectId: child.projectId,
      parentThreadId: parent.threadId,
      parentProjectId: parent.projectId
    })))

  ipc.handle('threadTasks:detach-linked-chat', (_event, params: unknown): ThreadTaskActionResult => {
    const record = isRecord(params) ? params : {}
    const threadId = requireString(record.threadId, 'threadId')
    const projectId = requireString(record.projectId, 'projectId')
    const linkedChats = host.tasks.linkedChats
    if (!linkedChats) return { ok: false, error: NOT_CONNECTED }
    linkedChats.detach({ threadId, projectId })
    return { ok: true }
  })

  ipc.handle('threadTasks:owned-list', (): OwnedThreadRecord[] => host.ownedThreads.list())

  ipc.handle('threadTasks:owned-ensure', (_event, value: unknown): Promise<OwnedThreadRecord> => {
    return host.ensureOwnedThread(readOwnedThreadRequest(value))
  })

  ipc.handle('threadTasks:owned-set-paused', async (_event, params: unknown): Promise<OwnedThreadRecord | null> => {
    const record = isRecord(params) ? params : {}
    const threadId = requireString(record.threadId, 'threadId')
    if (typeof record.paused !== 'boolean') throw new Error('paused must be a boolean.')
    return (await host.setOwnedThreadPaused?.(threadId, record.paused)) ?? null
  })

  ipc.handle('threadTasks:owned-set-archived', async (_event, params: unknown): Promise<OwnedThreadRecord | null> => {
    const record = isRecord(params) ? params : {}
    const threadId = requireString(record.threadId, 'threadId')
    if (typeof record.archived !== 'boolean') throw new Error('archived must be a boolean.')
    return (await host.setOwnedThreadArchived?.(threadId, record.archived)) ?? null
  })

  ipc.handle('threadTasks:owned-memory-list', async (_event, value: unknown): Promise<OwnedThreadMemoryFile[]> => {
    return (await host.listOwnedMemory?.(requireString(value, 'threadId'))) ?? []
  })

  ipc.handle('threadTasks:owned-memory-delete', async (_event, params: unknown): Promise<void> => {
    const record = isRecord(params) ? params : {}
    await host.deleteOwnedMemoryFile?.(requireString(record.threadId, 'threadId'), requireString(record.fileName, 'fileName'))
  })

  ipc.handle('threadTasks:owned-record-check-in', (_event, params: unknown): OwnedThreadRecord | null => {
    const record = isRecord(params) ? params : {}
    const threadId = requireString(record.threadId, 'threadId')
    if (typeof record.fingerprint !== 'string') throw new Error('fingerprint must be a string.')
    return host.ownedThreads.recordCheckIn(threadId, record.fingerprint)
  })

  ipc.handle('threadTasks:owned-delete', async (_event, value: unknown): Promise<boolean> => {
    const threadId = requireString(value, 'threadId')
    return (await host.deleteOwnedThread?.(threadId)) ?? false
  })

  ipc.handle('threadTasks:running-threads', async (_event, params: unknown): Promise<RunningThreadsSnapshot> => {
    const record = isRecord(params) ? params : {}
    const conductorThreadId = typeof record.conductorThreadId === 'string' ? record.conductorThreadId : undefined
    const finishedSinceMs = typeof record.finishedSinceMs === 'number' && Number.isFinite(record.finishedSinceMs)
      ? record.finishedSinceMs
      : undefined
    return (await host.listRunningThreads?.({ conductorThreadId, finishedSinceMs })) ?? { activeThreads: [], recentFinished: [] }
  })

  ipc.handle('threadTasks:owned-check-in', async (_event, params: unknown): Promise<BackgroundCheckInResult> => {
    const record = isRecord(params) ? params : {}
    const threadId = requireString(record.threadId, 'threadId')
    const prompt = requireString(record.prompt, 'prompt')
    const requireExistingTurns = typeof record.requireExistingTurns === 'boolean' ? record.requireExistingTurns : undefined
    const notificationTitle = typeof record.notificationTitle === 'string' && record.notificationTitle.trim()
      ? record.notificationTitle.trim()
      : undefined
    return (await host.startOwnedCheckIn?.({
      threadId,
      prompt,
      requireExistingTurns,
      notificationTitle
    })) ?? { started: false }
  })

  ipc.handle('threadTasks:owned-send', (_event, params: unknown): Promise<void> => {
    const record = isRecord(params) ? params : {}
    const threadId = requireString(record.threadId, 'threadId')
    if (!Array.isArray(record.input) || record.input.length === 0) throw new Error('input must be a non-empty array.')
    return host.sendOwnedMessage({ threadId, input: record.input })
  })

  ipc.handle('threadTasks:owned-channels-list', (): OwnedChannelSnapshot[] => {
    return host.ownedChannels?.listSnapshots() ?? []
  })

  ipc.handle('threadTasks:owned-channel-mark-read', (_event, value: unknown): void => {
    const threadId = requireString(value, 'threadId')
    host.markOwnedChannelRead?.(threadId)
  })

  ipc.handle('threadTasks:owned-channel-viewing', (_event, value: unknown): void => {
    const threadId = typeof value === 'string' && value.trim() ? value.trim() : null
    host.setViewingOwnedChannel?.(threadId)
  })

  ipc.handle('threadTasks:answer-offer', async (_event, params: unknown): Promise<ThreadTaskActionResult> => {
    const { threadId, taskId } = readTaskRef(params)
    const answer = readOfferAnswer((params as { answer?: unknown }).answer)
    const connection = host.getConnection(threadId)
    if (!connection) return { ok: false, error: NOT_CONNECTED }
    return host.tasks.answerOffer(connection, threadId, taskId, answer)
  })

  ipc.handle('threadTasks:start', async (_event, params: unknown): Promise<ThreadTaskStartResult[]> => {
    const threadId = requireString((params as { threadId?: unknown } | undefined)?.threadId, 'threadId')
    const rawIds = (params as { taskIds?: unknown }).taskIds
    const taskIds = Array.isArray(rawIds) ? rawIds.map((id) => requireString(id, 'taskIds')) : []
    const options = readStartOptions((params as { options?: unknown }).options)
    const connection = host.getConnection(threadId)
    if (!connection) return taskIds.map((taskId) => ({ taskId, ok: false, error: NOT_CONNECTED }))
    return host.tasks.startProposals(connection, threadId, taskIds, options)
  })

  ipc.handle('threadTasks:dismiss-question', (_event, params: unknown): ThreadTaskActionResult => {
    const record = isRecord(params) ? params : {}
    const threadId = requireString(record.threadId, 'threadId')
    const callId = requireString(record.callId, 'callId')
    if (!host.getConnection(threadId)) return { ok: false, error: NOT_CONNECTED }
    host.tasks.dismissQuestion(threadId, callId)
    return { ok: true }
  })

  ipc.handle('threadTasks:dismiss', (_event, params: unknown): ThreadTaskActionResult => {
    const { threadId, taskId } = readTaskRef(params)
    const connection = host.getConnection(threadId)
    const task = host.tasks.snapshot(threadId).tasks.find((candidate) => candidate.id === taskId)
    if (!connection || !task || !sameFilePath(task.workspacePath, connection.workspacePath)) return { ok: false, error: NOT_CONNECTED }
    const outcome = host.tasks.dismiss(threadId, taskId)
    return outcome === 'dismissed' ? { ok: true } : { ok: false, error: `This task cannot be dismissed (${outcome}).` }
  })

  ipc.handle('threadTasks:mark-kept-here', (_event, params: unknown): ThreadTaskActionResult => {
    const { threadId, taskId } = readTaskRef(params)
    const connection = host.getConnection(threadId)
    const task = host.tasks.snapshot(threadId).tasks.find((candidate) => candidate.id === taskId)
    if (!connection || !task || !sameFilePath(task.workspacePath, connection.workspacePath)) return { ok: false, error: NOT_CONNECTED }
    return host.tasks.markKeptHere(threadId, taskId)
  })
}

function readConductorScope(value: unknown): ConductorScope | undefined {
  if (value == null) return undefined
  if (!isRecord(value)) throw new Error('scope must be an object.')
  const name = requireString(value.name, 'scope.name')
  if (name.length > CONDUCTOR_SPACE_NAME_LIMIT) {
    throw new Error(`scope.name must be at most ${CONDUCTOR_SPACE_NAME_LIMIT} characters.`)
  }
  if (!Array.isArray(value.projectIds)) throw new Error('scope.projectIds must be an array.')
  const projectIds = [...new Set(value.projectIds.map((id) => requireString(id, 'scope.projectIds')))]
  let instructions: string | undefined
  if (value.instructions != null) {
    if (typeof value.instructions !== 'string') throw new Error('scope.instructions must be a string.')
    const trimmed = value.instructions.trim()
    if (trimmed.length > CONDUCTOR_SPACE_INSTRUCTIONS_LIMIT) {
      throw new Error(`scope.instructions must be at most ${CONDUCTOR_SPACE_INSTRUCTIONS_LIMIT} characters.`)
    }
    if (trimmed) instructions = trimmed
  }
  const appearance = value.appearance == null ? undefined : normalizeProjectAppearance(value.appearance, { keepDefault: true })
  const scope: ConductorScope = { name, projectIds }
  if (instructions) scope.instructions = instructions
  if (appearance) scope.appearance = appearance
  for (const key of ['conductorModel', 'workerModel'] as const) {
    if (value[key] == null) continue
    const selection = readModelSelection(value[key])
    if (!selection) throw new Error(`Invalid scope.${key}.`)
    scope[key] = selection
  }
  return scope
}

function readOwnedThreadRequest(value: unknown): OwnedThreadRequest {
  const record = isRecord(value) ? value : {}
  const config = isRecord(record.config) ? record.config : {}
  const approvalPolicy = config.approvalPolicy === 'prompt' || config.approvalPolicy === 'autoApprove' ? config.approvalPolicy : undefined
  const excluded = Array.isArray(config.codeModeExcludedNamespaces)
    ? config.codeModeExcludedNamespaces.filter((ns): ns is string => typeof ns === 'string' && ns.trim().length > 0)
    : undefined
  const scope = readConductorScope(record.scope)
  const pluginId = requireString(record.pluginId, 'pluginId')
  const key = requireString(record.key, 'key')
  const sharedMemory = pluginId === CONDUCTOR_KEY && isRecord(config.sharedMemory) && config.sharedMemory.own === true
    ? spaceSharedMemory(key, true)
    : undefined
  return {
    pluginId,
    key,
    ...(typeof record.space === 'string' && record.space.trim() ? { space: record.space.trim() } : {}),
    title: requireString(record.title, 'title'),
    ...(record.presentation === 'chat' ? { presentation: 'chat' as const } : {}),
    ...(scope ? { scope } : {}),
    config: {
      developerInstructions: typeof config.developerInstructions === 'string' ? config.developerInstructions : '',
      ...(approvalPolicy ? { approvalPolicy } : {}),
      ...(excluded?.length ? { codeModeExcludedNamespaces: excluded } : {}),
      ...(sharedMemory ? { sharedMemory } : {})
    }
  }
}

function readTaskRef(params: unknown): { threadId: string; taskId: string } {
  const record = isRecord(params) ? params : {}
  return {
    threadId: requireString(record.threadId, 'threadId'),
    taskId: requireString(record.taskId, 'taskId')
  }
}

function readOfferAnswer(value: unknown): ThreadOfferAnswer {
  if (isRecord(value) && value.choice === 'here') return { choice: 'here' }
  if (isRecord(value) && value.choice === 'newThread') {
    const options = readStartOptions(value.options)
    return { choice: 'newThread', ...(options ? { options } : {}) }
  }
  throw new Error('answer.choice must be "newThread" or "here".')
}

function readStartOptions(value: unknown): ThreadTaskStartOptions | undefined {
  return isRecord(value) ? value as ThreadTaskStartOptions : undefined
}

function requireString(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} must be a non-empty string.`)
  return value.trim()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value)
}
