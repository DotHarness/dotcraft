import type { Notification } from 'electron'
import {
  isOwnedThreadId,
  PROJECT_CONNECTED_CHANNEL,
  type BackgroundCheckInRequest,
  type BackgroundCheckInResult,
  type OwnedThreadMessage,
  type OwnedThreadRecord,
  type RecentFinishedThreadDigest,
  type RunningThreadDigest,
  type RunningThreadsSnapshot
} from '../../shared/ownedThreads'
import { createDesktopNotification } from '../desktopNotification'
import { sendDesktopAppServerRequest, threadTaskConnection } from '../desktopRuntimeThreadTools'
import { notificationThreadActivation } from '../windows/windowNotifications'
import type { DesktopWindowRuntime } from '../windows/windowRuntime'
import { listThreadProjects, openThreadProject } from '../windows/windowThreadProjects'
import type { WorkspaceConnectionEntry } from '../windows/windowTypes'
import { classifyActiveThread, type ActiveThreadSummaryWire } from './activeThreads'
import type { DesktopOwnedThreads } from './ownedThreads'
import { DESKTOP_TURN_TRIGGERS } from '../../shared/turnTriggers'

interface ThreadSummaryWithReadStateWire extends ActiveThreadSummaryWire {
  readState?: { firstUnread?: unknown } | null
}

interface OwnedThreadNotificationState {
  titleByThreadId: Map<string, string>
  activeNotifications: Map<string, Notification>
}

const states = new WeakMap<DesktopWindowRuntime, OwnedThreadNotificationState>()

function stateFor(ctx: DesktopWindowRuntime): OwnedThreadNotificationState {
  let state = states.get(ctx)
  if (!state) {
    state = {
      titleByThreadId: new Map(),
      activeNotifications: new Map()
    }
    states.set(ctx, state)
  }
  return state
}

export function formatOwnedNotificationPreview(text: string): string {
  const collapsed = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return collapsed.length > 160 ? `${collapsed.slice(0, 159)}…` : collapsed
}

export function emitProjectConnected(ctx: DesktopWindowRuntime, entry: WorkspaceConnectionEntry): void {
  const win = ctx.mainWindow
  if (!win || win.isDestroyed() || ctx.runtimeIsStopping()) return
  win.webContents.send(PROJECT_CONNECTED_CHANNEL, {
    id: entry.projectId,
    workspacePath: entry.workspacePath
  })
}

export function attachOwnedThreadNotificationCleanup(ctx: DesktopWindowRuntime): () => void {
  return () => {
    const state = states.get(ctx)
    if (!state) return
    for (const notification of state.activeNotifications.values()) notification.close()
    state.activeNotifications.clear()
    state.titleByThreadId.clear()
  }
}

export function clearOwnedThreadCheckInState(ctx: DesktopWindowRuntime, threadId: string): void {
  const state = states.get(ctx)
  if (!state) return
  state.titleByThreadId.delete(threadId)
  dismissOwnedNotification(state, threadId)
}

export async function collectRunningThreadsSnapshot(
  ctx: DesktopWindowRuntime,
  options?: { conductorThreadId?: string; finishedSinceMs?: number }
): Promise<RunningThreadsSnapshot> {
  const projects = (await listThreadProjects(ctx)).filter((project) => project.running)
  const activeThreads: RunningThreadDigest[] = []
  const recentFinished: RecentFinishedThreadDigest[] = []
  const conductorThreadId = options?.conductorThreadId
  const finishedSinceMs = options?.finishedSinceMs
  const stopped = new Set((conductorThreadId ? ctx.app?.tasks?.linkedChats?.stoppedChildren(conductorThreadId) ?? [] : [])
    .map(({ threadId, projectId }) => JSON.stringify([projectId, threadId])))

  await Promise.allSettled(
    projects.map(async (project) => {
      const entry = ctx.workspaceConnections.get(project.id)
      if (!entry?.connected) return
      const connection = threadTaskConnection(entry.client, entry.workspacePath, ctx.desktopThreadToolOptions(entry))
      const result = await connection.request<{ data?: ThreadSummaryWithReadStateWire[] }>('thread/list', {
        status: 'active',
        limit: 50
      })
      for (const thread of result.data ?? []) {
        if (!thread.id || isOwnedThreadId(thread.id)) continue
        if (stopped.has(JSON.stringify([project.id, thread.id]))) continue
        const classified = classifyActiveThread(thread)
        if (classified) {
          activeThreads.push({
            id: thread.id,
            projectId: project.id,
            activeState: classified.activeState,
            waitingFor: classified.waitingFor
          })
          continue
        }
        if (finishedSinceMs != null && thread.readState?.firstUnread != null && typeof thread.lastActiveAt === 'string') {
          const updatedMs = Date.parse(thread.lastActiveAt)
          if (Number.isFinite(updatedMs) && updatedMs >= finishedSinceMs) {
            recentFinished.push({
              id: thread.id,
              projectId: project.id,
              lastActiveAt: thread.lastActiveAt
            })
          }
        }
      }
    })
  )

  return { activeThreads, recentFinished }
}

function openOwnedThreadProject(ctx: DesktopWindowRuntime, record: OwnedThreadRecord): Promise<WorkspaceConnectionEntry> {
  return openThreadProject(ctx, {
    id: ctx.localProjectId(record.workspacePath),
    name: 'Chats',
    path: record.workspacePath
  })
}

export async function sendOwnedThreadMessage(
  ctx: DesktopWindowRuntime,
  ownedThreads: DesktopOwnedThreads,
  { threadId, input }: OwnedThreadMessage
): Promise<void> {
  const record = ownedThreads.findByThreadId(threadId)
  if (!record) throw new Error(`Thread '${threadId}' is not available.`)
  const entry = await openOwnedThreadProject(ctx, record)
  await sendDesktopAppServerRequest(entry.client, 'turn/startOrEnqueue', { threadId, input }, undefined, ctx.desktopThreadToolOptions(entry))
}

export async function startOwnedThreadBackgroundCheckIn(
  ctx: DesktopWindowRuntime,
  ownedThreads: DesktopOwnedThreads,
  request: BackgroundCheckInRequest
): Promise<BackgroundCheckInResult> {
  if (ctx.runtimeIsStopping()) return { started: false }
  const record = ownedThreads.findByThreadId(request.threadId)
  if (!record || record.paused) return { started: false }

  try {
    const entry = await openOwnedThreadProject(ctx, record)
    const threadRead = await entry.client.sendRequest<{
      thread?: { status?: string; runtime?: { running?: boolean; activeTurnId?: string | null } }
    }>('thread/read', { threadId: record.threadId })
    if (!threadRead.thread || threadRead.thread.status === 'archived') return { started: false }
    if (threadRead.thread.runtime?.running || threadRead.thread.runtime?.activeTurnId) return { started: false }

    if (request.requireExistingTurns !== false) {
      const recentTurns = await entry.client.sendRequest<{ data?: Array<{ id?: string }> }>('thread/turns/list', {
        threadId: record.threadId,
        itemsView: 'summary',
        sortDirection: 'descending',
        limit: 1
      })
      if (!recentTurns.data?.length) return { started: false }
    }

    const started = await sendDesktopAppServerRequest<{ turn?: { id?: string } }>(
      entry.client,
      'turn/startOrEnqueue',
      {
        threadId: record.threadId,
        kickoff: true,
        turnTrigger: DESKTOP_TURN_TRIGGERS.conductorCheckIn,
        input: [{ type: 'text', text: request.prompt }]
      },
      undefined,
      ctx.desktopThreadToolOptions(entry)
    )
    const state = stateFor(ctx)
    if (request.notificationTitle) state.titleByThreadId.set(record.threadId, request.notificationTitle)
    return { started: true, turnId: started.turn?.id }
  } catch {
    return { started: false }
  }
}

export function showOwnedChannelNotification(
  ctx: DesktopWindowRuntime,
  record: OwnedThreadRecord,
  text: string
): void {
  if (!text.trim()) return
  const win = ctx.mainWindow
  if (!win || win.isDestroyed() || win.isFocused()) return
  if (ctx.settings.notifications?.questions === false && ctx.settings.notifications?.approvalRequests === false) return
  const entry = [...ctx.workspaceConnections.values()].find(
    (candidate) => candidate.workspacePath === record.workspacePath
  ) ?? ctx.workspaceConnections.get(ctx.localProjectId(record.workspacePath))
  if (!entry) return
  const state = stateFor(ctx)
  const activation = notificationThreadActivation(ctx, entry, record.threadId)
  const notification = createDesktopNotification({
    title: state.titleByThreadId.get(record.threadId) || record.title,
    body: formatOwnedNotificationPreview(text)
  }, {
    ...activation,
    open: () => {
      dismissOwnedNotification(state, record.threadId)
      activation.open()
    }
  })
  if (!notification) return

  dismissOwnedNotification(state, record.threadId)
  notification.on('close', () => {
    if (state.activeNotifications.get(record.threadId) === notification) {
      state.activeNotifications.delete(record.threadId)
    }
  })
  state.activeNotifications.set(record.threadId, notification)
  notification.show()
}

export function dismissOwnedChannelNotification(ctx: DesktopWindowRuntime, threadId: string): void {
  const state = states.get(ctx)
  if (!state) return
  dismissOwnedNotification(state, threadId)
}

function dismissOwnedNotification(state: OwnedThreadNotificationState, threadId: string): void {
  const existing = state.activeNotifications.get(threadId)
  if (!existing) return
  state.activeNotifications.delete(threadId)
  existing.close()
}
