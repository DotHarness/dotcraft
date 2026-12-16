import { BrowserWindow, ipcMain } from 'electron'
import { isForgeRefTarget, type ForgeRefTarget } from '../../shared/forgeReferences'
import { normalizePullRequestAutoFixSettings, type AutoFixView } from '../../shared/pullRequestAutoFix'
import type { DesktopApplicationServices } from '../desktopApplicationServices'
import { sendDesktopAppServerRequest } from '../desktopRuntimeThreadTools'
import { threadProjectForEntry } from '../windows/windowThreadProjects'
import type { WorkspaceConnectionEntry } from '../windows/windowTypes'

function findEntryForThread(
  app: DesktopApplicationServices,
  owner: BrowserWindow | null,
  threadId: string,
  workspacePath?: string
): { runtime: NonNullable<ReturnType<DesktopApplicationServices['windowFor']>>; entry: WorkspaceConnectionEntry } | null {
  const candidates = [
    ...(owner ? [app.windowFor(owner)].filter((w): w is NonNullable<typeof w> => Boolean(w)) : []),
    ...app.windows.values()
  ]
  const seen = new Set(candidates)
  for (const runtime of seen) {
    for (const entry of runtime.workspaceConnections.values()) {
      if (!entry.connected) continue
      if (entry.threads.some(item => item && typeof item === 'object' && (item as { id?: string }).id === threadId)) {
        return { runtime, entry }
      }
    }
  }
  if (workspacePath) {
    for (const runtime of seen) {
      const key = runtime.normalizeWorkspaceConnectionKey(workspacePath)
      const entry = runtime.workspaceConnections.get(key)
      if (entry?.connected) return { runtime, entry }
    }
  }
  return null
}

export function registerPullWatchIpc(app: DesktopApplicationServices): void {
  ipcMain.handle('pullWatches:views', (): Record<string, AutoFixView> => app.pullWatches.getViews())

  ipcMain.handle('pullWatches:inspect', async (_event, params: unknown): Promise<AutoFixView | null> => {
    if (!params || typeof params !== 'object') return null
    const { threadId, pull } = params as { threadId?: unknown; pull?: unknown }
    if (typeof threadId !== 'string' || !threadId.trim() || !isForgeRefTarget(pull) || pull.kind !== 'pull') {
      return null
    }
    return app.pullWatches.inspectPull(threadId, pull)
  })

  ipcMain.handle('pullWatches:set-enabled', async (event, params: unknown): Promise<void> => {
    if (!params || typeof params !== 'object') throw new Error('Invalid Auto-fix request.')
    const { threadId, enabled, pull, workspacePath } = params as {
      threadId?: unknown
      enabled?: unknown
      pull?: unknown
      workspacePath?: unknown
    }
    if (typeof threadId !== 'string' || !threadId.trim() || typeof enabled !== 'boolean') {
      throw new Error('Invalid Auto-fix request.')
    }
    if (!enabled) {
      app.pullWatches.disable(threadId)
      return
    }
    if (!isForgeRefTarget(pull) || pull.kind !== 'pull') {
      throw new Error('Missing pull request target.')
    }
    const owner = BrowserWindow.fromWebContents(event.sender)
    const found = findEntryForThread(
      app,
      owner,
      threadId,
      typeof workspacePath === 'string' ? workspacePath : undefined
    )
    if (!found) throw new Error('Chat workspace is not connected.')
    const { runtime, entry } = found
    const project = threadProjectForEntry(runtime, entry)
    const threadObj = entry.threads.find(item => item && typeof item === 'object' && (item as { id?: string }).id === threadId) as { displayName?: string } | undefined
    const prefs = normalizePullRequestAutoFixSettings(app.settings.pullRequestAutoFix)
    await app.pullWatches.enable({
      chat: {
        threadId,
        projectId: project.id,
        projectName: project.name,
        workspacePath: entry.workspacePath,
        title: threadObj?.displayName?.trim() || threadId,
        ...(entry.kind === 'remote' ? { remote: true } : {})
      },
      pull: pull as ForgeRefTarget,
      reach: prefs.reach,
      connection: {
        projectId: project.id,
        request: (method, requestParams) => method === 'turn/startOrEnqueue'
          ? sendDesktopAppServerRequest(entry.client, method, requestParams, undefined, runtime.desktopThreadToolOptions(entry))
          : entry.client.sendRequest(method, requestParams)
      }
    })
  })
}
