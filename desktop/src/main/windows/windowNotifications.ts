import { buildWorkspaceOpenDeepLink } from '../../shared/desktopDeepLink'
import { createDesktopNotification, type DesktopNotificationActivation } from '../desktopNotification'
import { notificationPreview } from '../notificationPreview'
import { notificationsSilent, resolveTaskCompletionNotificationMode } from '../settings'
import { isCurrentWorkspaceRequestSource } from './windowNodeReplMcp'
import type { DesktopWindowRuntime } from './windowRuntime'
import type { WorkspaceConnectionEntry } from './windowTypes'

export function notificationThreadActivation(
  ctx: DesktopWindowRuntime,
  source: WorkspaceConnectionEntry,
  threadId: string
): DesktopNotificationActivation {
  if (source.kind !== 'remote') {
    const workspacePath = source.localWorkspacePath ?? source.workspacePath
    return {
      url: buildWorkspaceOpenDeepLink(workspacePath, threadId),
      open: () => { void ctx.app.openDesktopWindow(workspacePath, threadId).catch(console.warn) }
    }
  }
  return {
    open: () => { void openRemoteThread(ctx, source.key, threadId).catch(console.warn) }
  }
}

async function openRemoteThread(source: DesktopWindowRuntime, projectKey: string, threadId: string): Promise<void> {
  const available = [...source.app.windows.values()].flatMap((ctx) => {
    const entry = ctx.workspaceConnections.get(projectKey)
    return entry && isCurrentWorkspaceRequestSource(ctx, entry) ? [{ ctx, entry }] : []
  })
  const target = available.find(({ entry }) => entry.role === 'foreground') ?? available[0]
  if (!target) return
  const { ctx, entry } = target
  if (entry.role !== 'foreground' || ctx.wireClient !== entry.client) {
    if (!await ctx.promoteWorkspaceConnection(entry)) return
  }
  ctx.openCurrentWorkspaceThread(threadId)
}

export function isProjectFocused(ctx: DesktopWindowRuntime, entry: WorkspaceConnectionEntry): boolean {
  return [...ctx.app.windows.values()].some((window) =>
    window.mainWindow?.isDestroyed() === false && window.mainWindow.isFocused()
    && window.workspaceConnections.get(entry.key)?.role === 'foreground')
}

export function showJobResultNotification(
  ctx: DesktopWindowRuntime,
  entry: WorkspaceConnectionEntry,
  params: unknown
): void {
  if (entry.kind !== 'remote' && ctx.app.hasTray()) return
  const connected = [...ctx.app.windows.values()].find((window) => window.workspaceConnections.get(entry.key)?.connected)
  if (connected !== ctx) return
  const mode = resolveTaskCompletionNotificationMode(ctx.settings)
  if (mode === 'never' || (mode !== 'always' && isProjectFocused(ctx, entry))) return
  const result = (params ?? {}) as { jobName?: string; result?: string; error?: string; threadId?: string }
  const threadId = typeof result.threadId === 'string' ? result.threadId.trim() : ''
  const title = result.jobName ?? 'Job'
  const body = notificationPreview(result.error || result.result || 'Job completed')

  try {
    createDesktopNotification(
      { title, body, silent: notificationsSilent(ctx.settings) },
      threadId ? notificationThreadActivation(ctx, entry, threadId) : undefined,
      threadId ? { threadId, until: 'nextTurn' } : undefined
    )?.show()
  } catch (error) {
    console.warn('[desktop] job notification failed', error)
  }
}
